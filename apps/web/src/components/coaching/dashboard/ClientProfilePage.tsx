"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Camera,
  ChevronDown,
  ChevronLeft,
  KeyRound,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Trash2,
  Video,
  X,
} from "lucide-react";

import { CoachPrivateCallOverlay } from "@/components/calls/CoachPrivateCallOverlay";

import {
  fetchClientDeepDive,
  removeCoachClient,
  submitCheckinReview,
  updateClientSettings,
  type ClientDeepDive,
  type CohortClient,
  type ProgramWeek,
} from "@/lib/coachingApi";
import {
  buildClientWorkoutActivity,
  resolveClientWorkoutDetail,
  workoutsThisWeekCount,
} from "@/lib/coachClientWorkouts";
import { ClientDietPanel } from "../ClientDietPanel";
import { ClientIntakePanel } from "../ClientIntakePanel";
import { ClientWorkoutLogDetail, WorkoutListRow } from "../ClientWorkoutLogDetail";
import { clientHealth } from "./health";
import { billingLabel, goalLabel, nextAction, planWeekLabel } from "./clientCells";
import { waitingOnYou } from "./inboxStatus";
import { EditClientModal } from "./EditClientModal";
import { InviteClientAccessModal } from "./InviteClientAccessModal";
import {
  checkinDateIso,
  checkinPhotoEntries,
  clientLabel,
  fmtDate,
  gnum,
  gstr,
  gv,
  initialsFrom,
  pctLabel,
  prettify,
  relativeTime,
} from "./profileFormat";
import type { ClientProfileTab } from "./viewKeys";

const PRIMARY_TABS: { key: ClientProfileTab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "checkins", label: "Check-ins" },
  { key: "plan", label: "Program" },
  { key: "progress", label: "Progress" },
];

const MORE_TABS: { key: ClientProfileTab; label: string }[] = [
  { key: "workouts", label: "Workouts" },
  { key: "nutrition", label: "Nutrition" },
  { key: "messages", label: "Messages" },
  { key: "notes", label: "Notes" },
  { key: "activity", label: "Activity" },
];

// ─── Shared presentational atoms ────────────────────────────────────────────

function Card({
  title,
  action,
  children,
  className = "",
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-border-soft bg-surface p-5 sm:p-6 ${className}`}>
      {title || action ? (
        <div className="mb-4 flex items-center justify-between gap-3">
          {title ? (
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-text-muted">{title}</h3>
          ) : (
            <span />
          )}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="text-sm text-text-muted">{children}</p>;
}

type CheckinMediaEntry = ReturnType<typeof checkinPhotoEntries>[number];

function CheckinMediaPreview({
  entry,
  variant = "thumb",
}: {
  entry: CheckinMediaEntry;
  variant?: "thumb" | "detail";
}) {
  const duration =
    entry.kind === "video" && entry.durationSec != null
      ? ` · ${Math.round(entry.durationSec)}s`
      : "";
  if (entry.kind === "video") {
    const videoClass =
      variant === "detail"
        ? "max-h-[min(70vh,520px)] w-full rounded-xl bg-surface-muted object-contain"
        : "h-16 w-16 rounded-lg object-cover ring-1 ring-border-soft";
    return (
      <div className={variant === "thumb" ? "block" : "space-y-1.5"}>
        {variant === "detail" ? (
          <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            {entry.label}
            {duration}
          </p>
        ) : null}
        <video src={entry.url} controls playsInline className={videoClass} />
        {variant === "thumb" ? (
          <span className="mt-0.5 block text-[10px] text-text-muted">
            {entry.label}
            {duration}
          </span>
        ) : null}
      </div>
    );
  }
  if (variant === "detail") {
    return (
      <div className="space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{entry.label}</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={entry.url}
          alt={`${entry.label} progress photo`}
          className="max-h-[min(70vh,520px)] w-full rounded-xl bg-surface-muted object-contain"
        />
      </div>
    );
  }
  return (
    <a
      href={entry.url}
      target="_blank"
      rel="noopener noreferrer"
      className="group block"
      title={`Open ${entry.label} photo`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={entry.url}
        alt={`${entry.label} progress`}
        className="h-16 w-16 rounded-lg object-cover ring-1 ring-border-soft transition group-hover:ring-primary/50"
      />
      <span className="mt-0.5 block text-[10px] text-text-muted">{entry.label}</span>
    </a>
  );
}

// ─── Derived, real-data summaries ───────────────────────────────────────────

type WeightTrend = { latest: number; delta: number | null };

function weightTrend(series: ClientDeepDive["weight"] | undefined): WeightTrend | null {
  const pts = (series ?? [])
    .filter((p) => typeof p.weight_lbs === "number")
    .map((p) => ({ t: new Date(p.date).getTime(), w: p.weight_lbs as number }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);
  if (!pts.length) return null;
  const latest = pts[pts.length - 1]!;
  const cutoff = latest.t - 30 * 86_400_000;
  const prior = [...pts].reverse().find((p) => p.t <= cutoff);
  return { latest: latest.w, delta: prior && prior.t !== latest.t ? latest.w - prior.w : null };
}

function deltaLabel(delta: number | null, unit: string): string {
  if (delta == null) return "";
  const arrow = delta > 0 ? "↑" : delta < 0 ? "↓" : "→";
  return `${arrow} ${Math.abs(delta).toFixed(1)} ${unit} / 30d`;
}

function checkinFeeling(checkin: unknown): string | null {
  const feeling = gstr(checkin, "overall_feeling") || gstr(checkin, "feeling");
  return feeling ? prettify(feeling) : null;
}

// ─── Main page ──────────────────────────────────────────────────────────────

export function ClientProfilePage({
  client,
  initialTab = "overview",
  onBack,
  onBuildProgram,
  onAssignCardio,
  onOpenMessage,
  onDeleted,
  onUpdated,
}: {
  client: CohortClient;
  initialTab?: ClientProfileTab;
  onBack: () => void;
  onBuildProgram?: () => void;
  onAssignCardio?: () => void;
  onOpenMessage?: (clientId: string) => void;
  onDeleted?: (clientId: string) => void;
  onUpdated?: (clientId: string, patch: Partial<CohortClient>) => void;
}) {
  const [data, setData] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ClientProfileTab>(initialTab);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const profileTabsMenuRef = useRef<HTMLDetailsElement>(null);
  const [localClient, setLocalClient] = useState(client);
  const isLinked = Boolean(localClient.profile_id);

  useEffect(() => {
    setLocalClient(client);
  }, [client]);

  const deleteClient = async () => {
    const label = clientLabel(localClient);
    if (
      !window.confirm(
        `Delete ${label} from your roster? Their programs and coaching access will be removed. This can’t be undone.`,
      )
    ) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await removeCoachClient(localClient.id);
      onDeleted?.(localClient.id);
      if (!onDeleted) onBack();
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Couldn't delete this client.");
      setDeleting(false);
    }
  };

  useEffect(() => {
    setTab(initialTab);
  }, [client.id, initialTab]);

  // Keep the `tab` (+ client_id) query params in sync. First paint replaces;
  // later tab switches push so Chrome Back moves between profile tabs.
  const tabHistoryReadyRef = useRef(false);
  useEffect(() => {
    tabHistoryReadyRef.current = false;
  }, [client.id]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    params.set("view", params.get("view") || "clients");
    params.set("client_id", client.id);
    if (params.get("tab") === tab && params.get("client_id") === client.id) {
      tabHistoryReadyRef.current = true;
      return;
    }
    params.set("tab", tab);
    const next = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
    if (!tabHistoryReadyRef.current) {
      tabHistoryReadyRef.current = true;
      window.history.replaceState({ fitfoDashboard: true }, "", next);
      return;
    }
    window.history.pushState({ fitfoDashboard: true }, "", next);
  }, [tab, client.id]);

  const reload = useCallback(() => {
    fetchClientDeepDive(client.id)
      .then(setData)
      .catch(() => undefined);
  }, [client.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchClientDeepDive(client.id)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load client.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client.id]);

  const name = clientLabel(localClient);
  const health = clientHealth(localClient);
  const billing = billingLabel(localClient);
  const plan = planWeekLabel(localClient);
  const action = nextAction(localClient);
  const headerMeta = [
    localClient.last_activity_at
      ? `Active ${relativeTime(localClient.last_activity_at)}`
      : null,
    plan !== "—" ? plan : null,
    localClient.created_at ? `Since ${fmtDate(localClient.created_at)}` : null,
  ].filter((part): part is string => Boolean(part));

  const summary = useMemo(() => {
    const trend = weightTrend(data?.weight);
    const workoutPct = gnum(data?.adherence?.[0], "workout_adherence_pct");
    const nutritionPct = gnum(data?.adherence?.[0], "nutrition_adherence_pct");
    const thisWeek = data
      ? workoutsThisWeekCount(
          buildClientWorkoutActivity({
            workouts: data.workouts,
            workout_logs: data.workout_logs,
            mobile: data.mobile,
          }),
        )
      : 0;
    const latestCheckin = data?.weekly_check_ins?.[0] ?? null;
    const latestCheckinIso = checkinDateIso(latestCheckin);
    return [
      {
        label: "Workouts",
        big: workoutPct != null ? pctLabel(workoutPct) : String(thisWeek),
        sub: `${thisWeek} this week`,
        tab: "workouts" as const,
      },
      {
        label: "Weight",
        big: trend ? `${trend.latest.toFixed(1)} lb` : "—",
        sub: trend ? deltaLabel(trend.delta, "lb") || "No 30d change" : "No weigh-ins",
        tab: "progress" as const,
      },
      {
        label: "Nutrition",
        big: nutritionPct != null ? pctLabel(nutritionPct) : "—",
        sub: nutritionPct != null ? "last cycle" : "No data yet",
        tab: "nutrition" as const,
      },
      {
        label: "Check-in",
        big: latestCheckinIso ? relativeTime(latestCheckinIso) : "—",
        sub: latestCheckin ? checkinFeeling(latestCheckin) ?? "Submitted" : "None yet",
        tab: "checkins" as const,
      },
    ];
  }, [data]);

  const handleClientSaved = (patch: Partial<CohortClient>) => {
    setLocalClient((prev) => ({ ...prev, ...patch }));
    onUpdated?.(client.id, patch);
    reload();
  };

  const activeMoreTab = MORE_TABS.find((item) => item.key === tab) ?? null;
  const closeProfileTabsMenu = (restoreFocus = false) => {
    const menu = profileTabsMenuRef.current;
    menu?.removeAttribute("open");
    if (restoreFocus) {
      (menu?.querySelector("summary") as HTMLElement | null)?.focus();
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1180px]">
      <CoachPrivateCallOverlay
        clientId={localClient.id}
        open={callOpen && isLinked}
        peerLabel={name}
        cohortClient={localClient}
        onOpenProgram={onBuildProgram}
        onOpenCheckIns={() => setTab("checkins")}
        onClose={() => setCallOpen(false)}
      />

      <div className="sticky top-0 z-10 -mx-1 mb-5 border-b border-border-soft bg-[#070708]/85 px-1 py-2.5 backdrop-blur">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-sm font-semibold text-text-secondary transition hover:bg-surface-muted hover:text-text-primary"
        >
          <ChevronLeft size={18} />
          Clients
        </button>
      </div>

      {/* header — identity + primary actions only */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary-soft text-base font-bold text-primary-soft-text">
            {initialsFrom(name)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1
                className="truncate text-[22px] font-bold tracking-tight text-text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {name}
              </h1>
              <span
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-bold"
                style={{ background: health.bg, color: health.color }}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: health.color }} />
                {health.label}
              </span>
            </div>
            <p className="mt-1 truncate text-[13px] text-text-muted">
              {[
                ...headerMeta,
                localClient.email || null,
                billing.label !== "—" ? billing.label : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenMessage?.(localClient.id)}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-border-soft bg-surface-muted px-3.5 py-2 text-sm font-bold text-text-primary transition hover:border-primary/40"
          >
            <MessageSquare size={15} /> Message
          </button>
          <button
            type="button"
            disabled={!isLinked}
            title={
              isLinked
                ? "Start a 1:1 video call"
                : "Client must link their FitFo account before you can call"
            }
            onClick={() => setCallOpen(true)}
            className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
              isLinked
                ? "bg-primary text-black hover:bg-primary-bright"
                : "border border-border-soft bg-surface-muted text-text-muted"
            }`}
          >
            <Video size={15} /> Call
          </button>
          <div className="relative">
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              onClick={() => setMoreOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-border-soft bg-surface-muted px-3 py-2 text-sm font-bold text-text-primary transition hover:border-primary/40"
            >
              <MoreHorizontal size={16} />
              More
            </button>
            {moreOpen ? (
              <>
                <button
                  type="button"
                  aria-label="Close menu"
                  className="fixed inset-0 z-20 cursor-default"
                  onClick={() => setMoreOpen(false)}
                />
                <div
                  role="menu"
                  className="absolute right-0 z-30 mt-1.5 w-48 overflow-hidden rounded-xl border border-border-soft bg-surface py-1 shadow-lg"
                >
                  {!isLinked ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        setInviteOpen(true);
                      }}
                      className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-semibold text-text-primary hover:bg-surface-muted"
                    >
                      <KeyRound size={14} /> Access code
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setEditOpen(true);
                    }}
                    className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-semibold text-text-primary hover:bg-surface-muted"
                  >
                    <Pencil size={14} /> Edit info
                  </button>
                  {onBuildProgram ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        onBuildProgram();
                      }}
                      className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-semibold text-text-primary hover:bg-surface-muted"
                    >
                      Edit plan
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setTab("notes");
                    }}
                    className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-semibold text-text-primary hover:bg-surface-muted"
                  >
                    Add note
                  </button>
                  <div className="my-1 h-px bg-border-soft" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={deleting}
                    onClick={() => {
                      setMoreOpen(false);
                      void deleteClient();
                    }}
                    className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-semibold text-red-300 hover:bg-surface-muted disabled:opacity-50"
                  >
                    <Trash2 size={14} />
                    {deleting ? "Deleting…" : "Delete client"}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {deleteError ? (
        <p className="mt-3 text-sm text-red-400">{deleteError}</p>
      ) : null}

      {!isLinked ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/35 bg-primary/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-text-primary">Not linked yet</p>
            <p className="mt-0.5 text-[13px] text-text-secondary">
              Send an access code so they can join in the app.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-primary px-3.5 py-2 text-sm font-bold text-black transition hover:bg-primary-bright"
          >
            <KeyRound size={15} /> Get access code
          </button>
        </div>
      ) : null}

      {action.active ? (
        <button
          type="button"
          onClick={() => {
            if (action.label.toLowerCase().includes("intake")) setTab("overview");
            else if (action.label.toLowerCase().includes("check")) setTab("checkins");
            else if (action.label.toLowerCase().includes("message")) {
              onOpenMessage?.(localClient.id);
            } else setTab("overview");
          }}
          className="mt-5 flex w-full items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-left transition hover:bg-primary/15"
        >
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wide text-primary">Next up</p>
            <p className="mt-0.5 text-sm font-bold text-text-primary">{action.label}</p>
          </div>
          <span className="shrink-0 text-xs font-semibold text-primary">Go →</span>
        </button>
      ) : null}

      {/* Summary is overview context, not repeated navigation chrome on every tab. */}
      {tab === "overview" ? (
        <div className="mt-5 grid grid-cols-2 overflow-hidden rounded-xl border border-border-soft bg-surface-muted sm:grid-cols-4">
          {summary.map((cell, i) => (
            <button
              key={cell.label}
              type="button"
              onClick={() => setTab(cell.tab)}
              className={`px-4 py-3.5 text-left transition hover:bg-surface sm:px-5 sm:py-4 ${
                i > 0 ? "border-l border-border-soft" : ""
              } ${i === 2 ? "border-t border-border-soft sm:border-t-0" : ""} ${
                i === 3 ? "border-t border-border-soft sm:border-t-0" : ""
              }`}
            >
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-faint">
                {cell.label}
              </p>
              <p className="mt-1.5 text-base font-bold text-text-primary">{cell.big}</p>
              <p className="mt-0.5 text-xs text-text-muted">{cell.sub}</p>
            </button>
          ))}
        </div>
      ) : null}

      <nav className="sticky top-12 z-[5] mt-6 flex flex-wrap items-end gap-0.5 border-b border-border-soft bg-[#070708]/90 backdrop-blur">
        {PRIMARY_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-current={tab === t.key ? "page" : undefined}
            className={`shrink-0 border-b-2 px-3.5 py-3 text-[13px] font-semibold transition ${
              tab === t.key
                ? "border-primary text-text-primary"
                : "border-transparent text-text-muted hover:text-text-secondary"
            }`}
          >
            {t.label}
          </button>
        ))}
        <details
          ref={profileTabsMenuRef}
          className="group relative ml-auto"
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && event.currentTarget.contains(next)) return;
            closeProfileTabsMenu();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            closeProfileTabsMenu(true);
          }}
        >
          <summary
            className={`flex cursor-pointer list-none items-center gap-1 border-b-2 px-3.5 py-3 text-[13px] font-semibold transition [&::-webkit-details-marker]:hidden ${
              activeMoreTab
                ? "border-primary text-text-primary"
                : "border-transparent text-text-muted hover:text-text-secondary"
            }`}
          >
            {activeMoreTab?.label ?? "More"}
            <ChevronDown
              size={14}
              className="transition-transform group-open:rotate-180"
              aria-hidden
            />
          </summary>
          <button
            type="button"
            aria-label="Close profile sections"
            aria-hidden
            tabIndex={-1}
            className="fixed inset-0 z-20 cursor-default"
            onClick={() => closeProfileTabsMenu(true)}
          />
          <div
            className="absolute right-0 top-full z-30 mt-1.5 w-48 overflow-hidden rounded-xl border border-border-soft bg-surface py-1 shadow-2xl"
          >
            {MORE_TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setTab(item.key);
                  closeProfileTabsMenu(true);
                }}
                className={`flex w-full items-center px-3.5 py-2.5 text-left text-sm font-semibold transition hover:bg-surface-muted ${
                  tab === item.key ? "text-primary" : "text-text-primary"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </details>
      </nav>

      <div className="mt-6 pb-10">
        {loading ? (
          <p className="text-text-muted">Loading client…</p>
        ) : error ? (
          <p className="text-red-400">{error}</p>
        ) : data ? (
          <TabBody
            tab={tab}
            client={localClient}
            data={data}
            onBuildProgram={onBuildProgram}
            onAssignCardio={onAssignCardio}
            onOpenMessage={onOpenMessage}
            onGoToTab={setTab}
            onReload={reload}
          />
        ) : null}
      </div>

      {editOpen ? (
        <EditClientModal
          client={localClient}
          deepClient={
            data?.client && typeof data.client === "object"
              ? (data.client as Record<string, unknown>)
              : null
          }
          onClose={() => setEditOpen(false)}
          onSaved={handleClientSaved}
        />
      ) : null}

      {inviteOpen ? (
        <InviteClientAccessModal
          client={localClient}
          onClose={() => setInviteOpen(false)}
          onEmailSaved={(nextEmail) => {
            handleClientSaved({ email: nextEmail });
          }}
        />
      ) : null}
    </div>
  );
}

function TabBody({
  tab,
  client,
  data,
  onBuildProgram,
  onAssignCardio,
  onOpenMessage,
  onGoToTab,
  onReload,
}: {
  tab: ClientProfileTab;
  client: CohortClient;
  data: ClientDeepDive;
  onBuildProgram?: () => void;
  onAssignCardio?: () => void;
  onOpenMessage?: (clientId: string) => void;
  onGoToTab: (tab: ClientProfileTab) => void;
  onReload: () => void;
}) {
  switch (tab) {
    case "overview":
      return (
        <OverviewTab
          client={client}
          data={data}
          onGoToTab={onGoToTab}
          onBuildProgram={onBuildProgram}
        />
      );
    case "checkins":
      return <CheckinsTab data={data} onUpdated={onReload} />;
    case "progress":
      return <ProgressTab data={data} />;
    case "plan":
      return <PlanTab data={data} onBuildProgram={onBuildProgram} />;
    case "workouts":
      return (
        <WorkoutsTab
          data={data}
          onAssignCardio={onAssignCardio}
          onBuildProgram={onBuildProgram}
        />
      );
    case "nutrition":
      return <ClientDietPanel clientId={client.id} />;
    case "messages":
      return <MessagesTab client={client} onOpenMessage={onOpenMessage} />;
    case "notes":
      return <NotesTab data={data} />;
    case "activity":
      return <ActivityTab client={client} data={data} />;
    default:
      return null;
  }
}

// ─── Overview ────────────────────────────────────────────────────────────────

function OverviewTab({
  client,
  data,
  onGoToTab,
  onBuildProgram,
}: {
  client: CohortClient;
  data: ClientDeepDive;
  onGoToTab: (tab: ClientProfileTab) => void;
  onBuildProgram?: () => void;
}) {
  const activities = useMemo(
    () =>
      buildClientWorkoutActivity({
        workouts: data.workouts,
        workout_logs: data.workout_logs,
        mobile: data.mobile,
        limit: 5,
      }),
    [data],
  );

  const attention = useMemo(() => {
    const items: {
      tag: string;
      title: string;
      meta: string;
      go: ClientProfileTab | "message";
    }[] = [];
    if (waitingOnYou(client)) {
      const unread = client.unread_message_count ?? 0;
      items.push({
        tag: "MESSAGE",
        title:
          unread > 0
            ? `${unread} unread message${unread === 1 ? "" : "s"}`
            : "Message needs a reply",
        meta:
          client.awaiting_coach_reply_preview?.trim() ||
          client.pending_message_preview?.trim() ||
          "Open the thread to reply",
        go: "message",
      });
    }
    for (const flag of client.review_flags ?? []) {
      items.push({
        tag: (flag.flag_kind || "FLAG").toUpperCase().slice(0, 12),
        title: flag.flag_reason?.trim() || prettify(flag.flag_kind) || "Needs review",
        meta: "Flagged for coach review",
        go: "overview",
      });
    }
    return items;
  }, [client]);

  const goal = goalLabel(client);
  const latestCheckin = data.weekly_check_ins?.[0] ?? null;
  const program = data.program;

  return (
    <div className="flex w-full flex-col gap-6">
      {attention.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-primary/30 bg-primary/5">
          <p className="border-b border-primary/20 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wide text-primary">
            Needs you
          </p>
          {attention.map((a, i) => (
            <button
              key={`${a.tag}-${i}`}
              type="button"
              onClick={() => {
                if (a.go === "message") onGoToTab("messages");
                else onGoToTab(a.go);
              }}
              className="flex w-full items-center gap-3 border-b border-border-soft/50 px-4 py-3 text-left last:border-0 hover:bg-surface-muted/60"
            >
              <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-primary-soft px-2 text-[10.5px] font-bold text-primary-soft-text">
                {a.tag}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-text-primary">{a.title}</p>
                <p className="truncate text-xs text-text-muted">{a.meta}</p>
              </div>
            </button>
          ))}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Card
          title="Latest check-in"
          action={
            <button
              type="button"
              onClick={() => onGoToTab("checkins")}
              className="text-xs font-semibold text-primary transition hover:text-primary-bright"
            >
              All →
            </button>
          }
        >
          {latestCheckin ? (
            <CheckinVitals checkin={latestCheckin} />
          ) : (
            <EmptyNote>No check-ins yet.</EmptyNote>
          )}
        </Card>

        <Card
          title="Plan"
          action={
            <button
              type="button"
              onClick={() => onGoToTab("plan")}
              className="text-xs font-semibold text-primary transition hover:text-primary-bright"
            >
              Open →
            </button>
          }
        >
          {program ? (
            <div>
              <p className="text-sm font-bold text-text-primary">
                {gstr(program, "name") || "Untitled program"}
              </p>
              <p className="mt-1 text-xs text-text-muted">
                {[
                  Array.isArray(program.weeks) ? `${program.weeks.length} weeks` : null,
                  gnum(program, "sessions_per_week") != null
                    ? `${gstr(program, "sessions_per_week")} days / week`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Program assigned"}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <EmptyNote>No program assigned.</EmptyNote>
              {onBuildProgram ? (
                <button
                  type="button"
                  onClick={onBuildProgram}
                  className="w-fit rounded-[10px] bg-primary px-3.5 py-2 text-sm font-bold text-black transition hover:bg-primary-bright"
                >
                  Build program
                </button>
              ) : null}
            </div>
          )}
        </Card>
      </div>

      {goal !== "—" ? (
        <Card title="Goal">
          <p className="text-sm leading-relaxed text-text-primary line-clamp-3">{goal}</p>
        </Card>
      ) : null}

      <div>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-[13px] font-bold text-text-primary">Recent workouts</h3>
          <button
            type="button"
            onClick={() => onGoToTab("workouts")}
            className="text-xs font-semibold text-primary transition hover:text-primary-bright"
          >
            All →
          </button>
        </div>
        {activities.length ? (
          <div className="space-y-2">
            {activities.slice(0, 3).map((item) => (
              <WorkoutListRow
                key={item.id}
                title={item.title}
                subtitle={[
                  relativeTime(item.completedAt),
                  item.durationMin ? `${item.durationMin} min` : null,
                  item.setCount ? `${item.setCount} sets` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                source={item.source}
                onClick={() => onGoToTab("workouts")}
              />
            ))}
          </div>
        ) : (
          <Card>
            <EmptyNote>No workouts logged yet.</EmptyNote>
          </Card>
        )}
      </div>

      <div>
        <h3 className="mb-3 text-[13px] font-bold text-text-primary">Intake</h3>
        <Card>
          <ClientIntakePanel
            intake={data.intake ?? null}
            mobile={data.mobile ?? null}
            weight={data.weight}
            weeklyCheckIns={data.weekly_check_ins}
            progressPhotos={data.progress_photos}
          />
        </Card>
      </div>
    </div>
  );
}

function CheckinVitals({ checkin }: { checkin: Record<string, unknown> }) {
  const feeling = checkinFeeling(checkin);
  const scales = [
    { label: "Energy", value: gnum(checkin, "energy_level") },
    { label: "Stress", value: gnum(checkin, "stress_level") },
    { label: "Sleep", value: gnum(checkin, "sleep_quality") },
  ].filter((s) => s.value != null);
  const notes = gstr(checkin, "notes") || gstr(checkin, "what_worked");

  return (
    <div>
      {feeling ? (
        <p className="mb-2 text-lg font-bold text-text-primary">{feeling}</p>
      ) : null}
      {scales.length ? (
        <div className="flex flex-col gap-2">
          {scales.map((s) => (
            <div key={s.label} className="flex items-center gap-2.5">
              <span className="w-16 text-xs text-text-muted">{s.label}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded bg-surface-muted">
                <span
                  className="block h-full rounded bg-primary"
                  style={{ width: `${Math.min(100, (s.value! / 5) * 100)}%` }}
                />
              </span>
              <span className="w-8 text-right text-xs text-text-secondary">{s.value}/5</span>
            </div>
          ))}
        </div>
      ) : null}
      {notes ? (
        <p className="mt-3 text-xs italic leading-relaxed text-text-secondary">“{notes}”</p>
      ) : !feeling && !scales.length ? (
        <EmptyNote>No detail recorded for this check-in.</EmptyNote>
      ) : null}
    </div>
  );
}

// ─── Check-ins ────────────────────────────────────────────────────────────────

function CheckinsTab({ data, onUpdated }: { data: ClientDeepDive; onUpdated: () => void }) {
  const [selectedCheckin, setSelectedCheckin] = useState<Record<string, unknown> | null>(null);
  const [savingCadence, setSavingCadence] = useState(false);
  const [cadenceError, setCadenceError] = useState<string | null>(null);

  const clientId = data.client.id;
  const currentDays = gnum(data.client, "check_in_interval_days") ?? 7;

  const saveCadence = async (days: number) => {
    if (days === currentDays) return;
    setSavingCadence(true);
    setCadenceError(null);
    try {
      await updateClientSettings(clientId, { check_in_interval_days: days });
      onUpdated();
    } catch (e) {
      setCadenceError(e instanceof Error ? e.message : "Could not save check-in frequency.");
    } finally {
      setSavingCadence(false);
    }
  };

  return (
    <div className="space-y-5">
      {selectedCheckin ? (
        <WeeklyCheckInDetailModal
          checkin={selectedCheckin}
          onClose={() => setSelectedCheckin(null)}
          onReviewed={() => {
            setSelectedCheckin(null);
            onUpdated();
          }}
        />
      ) : null}

      <Card title="Check-in frequency">
        <p className="mb-3 text-sm text-text-secondary">
          Full questionnaire + progress photos (front, side, back) open on Mondays when set to
          Weekly. Daily check-in logs vitals every day and can include optional photos too.
        </p>
        <div className="flex flex-wrap gap-2">
          {[
            { days: 7, label: "Weekly" },
            { days: 3, label: "Every 3 days" },
            { days: 2, label: "Every 2 days" },
            { days: 1, label: "Daily" },
          ].map((opt) => {
            const active = currentDays === opt.days;
            return (
              <button
                key={opt.days}
                type="button"
                disabled={savingCadence}
                onClick={() => void saveCadence(opt.days)}
                className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
                  active
                    ? "border-primary bg-primary-soft text-primary-soft-text"
                    : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/40"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        {cadenceError ? <p className="mt-2 text-sm text-red-400">{cadenceError}</p> : null}
      </Card>

      <Card title={`Daily check-in (${data.checkins?.length ?? 0})`}>
        <p className="mb-3 text-sm text-text-secondary">
          Weight, steps, cardio, strength, optional pulse scores, and progress photos.
        </p>
        {(data.checkins?.length ?? 0) > 0 ? (
          <div className="space-y-2">
            {data.checkins.slice(0, 21).map((d, i) => {
              const pulse =
                d.pulse && typeof d.pulse === "object"
                  ? (d.pulse as {
                      questions?: { id: string; section: string; prompt: string }[];
                      answers?: Record<string, number>;
                    })
                  : null;
              const questions = pulse?.questions ?? [];
              const answers = pulse?.answers ?? {};
              const bySection = (section: string) =>
                questions
                  .filter((q) => q.section === section && answers[q.id] != null)
                  .map((q) => `${q.prompt.replace(/\?$/, "")} ${answers[q.id]}/5`);
              const sections = [
                { key: "workout", label: "Workout", rows: bySection("workout") },
                { key: "nutrition", label: "Nutrition", rows: bySection("nutrition") },
                { key: "cardio", label: "Cardio", rows: bySection("cardio") },
                { key: "overall", label: "Overall", rows: bySection("overall") },
              ].filter((s) => s.rows.length);
              const objectiveBits = [
                gnum(d, "weight") != null ? `${gnum(d, "weight")} lb` : null,
                gnum(d, "daily_steps") != null ? `${gnum(d, "daily_steps")} steps` : null,
                gstr(d, "workout_completed")
                  ? `Strength: ${prettify(gstr(d, "workout_completed")!)}`
                  : null,
              ].filter(Boolean);
              const dailyPhotos = checkinPhotoEntries(d);
              return (
                <div
                  key={i}
                  className="rounded-lg border border-border-soft bg-surface-muted px-3 py-2.5"
                >
                  <div className="text-sm font-semibold text-text-primary">
                    {fmtDate(gv(d, "date") ?? gv(d, "submitted_at"))}
                  </div>
                  {objectiveBits.length ? (
                    <div className="mt-1 text-xs text-text-secondary">{objectiveBits.join(" · ")}</div>
                  ) : null}
                  {dailyPhotos.length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {dailyPhotos.map((photo) => (
                        <CheckinMediaPreview
                          key={`${photo.url}-${photo.label}`}
                          entry={photo}
                          variant="thumb"
                        />
                      ))}
                    </div>
                  ) : null}
                  {sections.length ? (
                    <div className="mt-2 space-y-2">
                      {sections.map((sec) => (
                        <div key={sec.key}>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                            {sec.label}
                          </div>
                          <ul className="mt-0.5 space-y-0.5 text-xs text-text-secondary">
                            {sec.rows.map((row) => (
                              <li key={row}>{row}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  ) : !objectiveBits.length ? (
                    <div className="mt-1 text-xs text-text-muted">Submitted (no details)</div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyNote>No daily check-ins yet.</EmptyNote>
        )}
      </Card>

      <Card title={`Check-in history (${data.weekly_check_ins.length})`}>
        {data.weekly_check_ins.length ? (
          <div className="space-y-2">
            {data.weekly_check_ins.map((w, i) => {
              const media = checkinPhotoEntries(w);
              const thumb = media[0];
              const weightLabel =
                gnum(w, "weight_lbs") != null ? `${Math.round(gnum(w, "weight_lbs")!)} lb` : null;
              const workoutLabel =
                gnum(w, "adherence_workout_pct") != null
                  ? `workout ${pctLabel(gnum(w, "adherence_workout_pct"))}`
                  : "workout —";
              const nutritionLabel =
                gnum(w, "adherence_nutrition_pct") != null
                  ? `nutrition ${pctLabel(gnum(w, "adherence_nutrition_pct"))}`
                  : "nutrition —";

              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSelectedCheckin(w as Record<string, unknown>)}
                  className="flex w-full items-center gap-3 rounded-lg border border-border-soft bg-surface-muted px-3 py-2.5 text-left transition hover:border-primary/40 hover:bg-surface"
                >
                  {thumb ? (
                    thumb.kind === "video" ? (
                      <video
                        src={thumb.url}
                        className="h-11 w-11 shrink-0 rounded-lg object-cover"
                        muted
                        playsInline
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumb.url} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
                    )
                  ) : (
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface text-text-muted">
                      <Camera size={18} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-text-primary">
                      {fmtDate(gv(w, "week_start") ?? gv(w, "week_start_date"))}
                    </span>
                    {gv(w, "notes") ? (
                      <span className="mt-0.5 block truncate text-xs text-text-muted">
                        {gstr(w, "notes")}
                      </span>
                    ) : media.length ? (
                      <span className="mt-0.5 block text-xs text-text-muted">
                        {media.length === 1 ? "1 item" : `${media.length} items`} · Tap to view
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-right text-xs text-text-muted">
                    <span className="block">{workoutLabel}</span>
                    <span className="block">{nutritionLabel}</span>
                    {weightLabel ? (
                      <span className="block text-text-secondary">{weightLabel}</span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyNote>No check-ins yet.</EmptyNote>
        )}
      </Card>
    </div>
  );
}

function WeeklyCheckInDetailModal({
  checkin,
  onClose,
  onReviewed,
}: {
  checkin: Record<string, unknown>;
  onClose: () => void;
  onReviewed?: () => void;
}) {
  const photos = checkinPhotoEntries(checkin);
  const questionnaire =
    checkin.questionnaire && typeof checkin.questionnaire === "object"
      ? (checkin.questionnaire as Record<string, unknown>)
      : checkin;
  const alreadyReviewed = Boolean(gv(checkin, "reviewed_at"));
  const [feedback, setFeedback] = useState(gstr(checkin, "coach_feedback") || "");
  const [changesMade, setChangesMade] = useState("");
  const [targetsUpdated, setTargetsUpdated] = useState(false);
  const [programUpdated, setProgramUpdated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(alreadyReviewed);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const checkinId = gstr(checkin, "id");
  const sendReview = async () => {
    if (!checkinId || !feedback.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await submitCheckinReview(checkinId, {
        coachFeedback: feedback.trim(),
        coachAdjustments: {
          targets_updated: targetsUpdated,
          program_updated: programUpdated,
          updated_plan_available: targetsUpdated || programUpdated,
          changes_made: changesMade.trim() || undefined,
        },
      });
      setSent(true);
      onReviewed?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send review.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border-soft bg-surface shadow-2xl shadow-black/40"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="weekly-checkin-detail-title"
      >
        <div className="flex items-center justify-between border-b border-border-soft px-4 py-3">
          <h3 id="weekly-checkin-detail-title" className="text-sm font-semibold text-text-primary">
            Check-in · {fmtDate(gv(checkin, "week_start") ?? gv(checkin, "week_start_date"))}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {photos.length ? (
            <div className="space-y-3">
              {photos.map((photo) => (
                <CheckinMediaPreview
                  key={`${photo.url}-${photo.label}`}
                  entry={photo}
                  variant="detail"
                />
              ))}
            </div>
          ) : (
            <EmptyNote>No progress photos or videos for this check-in.</EmptyNote>
          )}

          <div className="space-y-2 text-sm text-text-secondary">
            {gnum(checkin, "weight") != null || gnum(checkin, "weight_lbs") != null ? (
              <p>
                <span className="text-text-muted">Weight:</span>{" "}
                <span className="text-text-primary">
                  {Math.round(gnum(checkin, "weight") ?? gnum(checkin, "weight_lbs")!)} lb
                </span>
              </p>
            ) : null}
            {(gnum(questionnaire, "workouts_completed") != null ||
              gnum(questionnaire, "workouts_planned") != null) && (
              <p>
                <span className="text-text-muted">Training:</span>{" "}
                {gnum(questionnaire, "workouts_completed") ?? 0}/
                {gnum(questionnaire, "workouts_planned") ?? "—"}
                {gnum(questionnaire, "adherence_workout_pct") != null
                  ? ` · ${gnum(questionnaire, "adherence_workout_pct")}%`
                  : ""}
              </p>
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
              {gnum(questionnaire, "energy_level") != null ? (
                <span>Energy {gstr(questionnaire, "energy_level")}/5</span>
              ) : null}
              {gnum(questionnaire, "stress_level") != null ? (
                <span>Stress {gstr(questionnaire, "stress_level")}/5</span>
              ) : null}
              {gnum(questionnaire, "hunger_level") != null ? (
                <span>Hunger {gstr(questionnaire, "hunger_level")}/5</span>
              ) : null}
              {gnum(questionnaire, "sleep_quality") != null ? (
                <span>Sleep {gstr(questionnaire, "sleep_quality")}/5</span>
              ) : null}
              {gnum(questionnaire, "soreness_level") != null ? (
                <span>Soreness {gstr(questionnaire, "soreness_level")}/5</span>
              ) : null}
            </div>
            {gv(questionnaire, "biggest_wins") ? (
              <p>
                <span className="text-text-muted">Wins:</span> {gstr(questionnaire, "biggest_wins")}
              </p>
            ) : null}
            {gv(questionnaire, "biggest_struggles") || gv(checkin, "what_did_not") ? (
              <p>
                <span className="text-text-muted">Struggles:</span>{" "}
                {gstr(questionnaire, "biggest_struggles") || gstr(checkin, "what_did_not")}
              </p>
            ) : null}
            {gv(questionnaire, "want_to_improve") || gv(questionnaire, "next_week_focus") ? (
              <p>
                <span className="text-text-muted">Improve:</span>{" "}
                {gstr(questionnaire, "want_to_improve") || gstr(questionnaire, "next_week_focus")}
              </p>
            ) : null}
            {gv(questionnaire, "questions_for_coach") || gv(checkin, "notes") ? (
              <p>
                <span className="text-text-muted">Questions:</span>{" "}
                {gstr(questionnaire, "questions_for_coach") || gstr(checkin, "notes")}
              </p>
            ) : null}
          </div>

          <div className="space-y-3 border-t border-border-soft pt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
              Coach review
            </p>
            {sent ? (
              <div className="space-y-2 rounded-xl bg-surface-muted p-3 text-sm text-text-secondary">
                <p className="font-semibold text-text-primary">Review sent</p>
                <p>{feedback.trim() || gstr(checkin, "coach_feedback")}</p>
              </div>
            ) : (
              <>
                <textarea
                  value={feedback}
                  onChange={(event) => setFeedback(event.target.value)}
                  rows={4}
                  placeholder="Write structured feedback for the client…"
                  className="w-full rounded-xl border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
                />
                <textarea
                  value={changesMade}
                  onChange={(event) => setChangesMade(event.target.value)}
                  rows={2}
                  placeholder="What changed? (targets, training, notes)"
                  className="w-full rounded-xl border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
                />
                <label className="flex items-center gap-2 text-sm text-text-secondary">
                  <input
                    type="checkbox"
                    checked={targetsUpdated}
                    onChange={(event) => setTargetsUpdated(event.target.checked)}
                  />
                  Nutrition targets updated
                </label>
                <label className="flex items-center gap-2 text-sm text-text-secondary">
                  <input
                    type="checkbox"
                    checked={programUpdated}
                    onChange={(event) => setProgramUpdated(event.target.checked)}
                  />
                  Training week updated
                </label>
                {error ? <p className="text-sm text-error">{error}</p> : null}
                <button
                  type="button"
                  disabled={saving || !feedback.trim()}
                  onClick={() => void sendReview()}
                  className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {saving ? "Sending…" : "Send review to client"}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Progress ────────────────────────────────────────────────────────────────

function ProgressTab({ data }: { data: ClientDeepDive }) {
  const trend = weightTrend(data.weight);
  const photos = useMemo(() => {
    const out: {
      url: string;
      label: string;
      date: string;
      kind: "photo" | "video";
      durationSec?: number;
    }[] = [];
    for (const c of data.weekly_check_ins ?? []) {
      const iso = checkinDateIso(c);
      for (const p of checkinPhotoEntries(c)) {
        out.push({
          url: p.url,
          label: p.label,
          date: iso ? fmtDate(iso) : "",
          kind: p.kind,
          durationSec: p.durationSec,
        });
      }
    }
    for (const p of data.progress_photos ?? []) {
      if (p.url) {
        out.push({
          url: p.url,
          label: prettify(p.angle ?? "Photo"),
          date: fmtDate(p.taken_at),
          kind: "photo",
        });
      }
    }
    return out;
  }, [data]);

  const measurements = data.measurements ?? [];
  const prs = data.prs ?? [];
  const cardioLogs = useMemo(() => data.cardio_logs ?? [], [data.cardio_logs]);
  const [cardioWindowStart] = useState(
    () => Date.now() - 7 * 24 * 60 * 60 * 1000,
  );
  const cardioMinutes7d = useMemo(() => {
    return cardioLogs.reduce((sum, row) => {
      const t = new Date(String(gv(row, "date") || gv(row, "created_at") || "")).getTime();
      if (!Number.isFinite(t) || t < cardioWindowStart) return sum;
      return sum + (gnum(row, "duration_min") ?? 0);
    }, 0);
  }, [cardioLogs, cardioWindowStart]);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Card title="Weight trend">
          {trend ? (
            <>
              <p className="text-lg font-bold text-text-primary">
                {trend.latest.toFixed(1)} lb{" "}
                <span className="text-sm font-medium text-text-muted">
                  {deltaLabel(trend.delta, "lb")}
                </span>
              </p>
              <WeightSparkline series={data.weight} />
            </>
          ) : (
            <EmptyNote>No weigh-ins recorded yet.</EmptyNote>
          )}
        </Card>
        <Card title="Measurements">
          {measurements.length ? (
            <div className="flex flex-col gap-2.5">
              {measurements.slice(0, 8).map((m, i) => (
                <div key={i} className="flex items-center justify-between text-sm">
                  <span className="text-text-secondary">{prettify(gstr(m, "name") || gstr(m, "kind") || "Measurement")}</span>
                  <span className="font-semibold text-text-primary">
                    {gnum(m, "value") != null ? `${gnum(m, "value")} ${gstr(m, "unit") || ""}`.trim() : "—"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyNote>No measurements logged.</EmptyNote>
          )}
        </Card>
      </div>

      <Card title="Cardio">
        {cardioLogs.length ? (
          <>
            <p className="mb-3 text-sm text-text-secondary">
              {cardioMinutes7d > 0
                ? `${cardioMinutes7d} min logged in the last 7 days`
                : "Recent sessions"}
            </p>
            <div className="flex flex-col gap-2.5">
              {cardioLogs.slice(0, 12).map((row, i) => (
                <div key={String(gv(row, "id") ?? i)} className="flex items-center justify-between text-sm">
                  <span className="font-semibold text-text-primary">
                    {prettify(gstr(row, "modality") || "Cardio")}
                    {gnum(row, "duration_min") != null ? (
                      <span className="ml-2 font-medium text-text-secondary">
                        {gnum(row, "duration_min")} min
                      </span>
                    ) : null}
                  </span>
                  <span className="text-xs text-text-muted">
                    {fmtDate(gv(row, "date") ?? gv(row, "created_at"))}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <EmptyNote>No cardio sessions logged yet.</EmptyNote>
        )}
      </Card>

      <Card
        title="Progress photos"
        action={
          <span className="inline-flex items-center gap-1.5 text-xs text-text-muted">
            <Lock size={12} /> Private · coach only
          </span>
        }
      >
        {photos.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {photos.slice(0, 12).map((p, i) => (
              <div key={`${p.url}-${i}`} className="overflow-hidden rounded-xl border border-border-soft bg-surface-muted">
                {p.kind === "video" ? (
                  <video src={p.url} controls playsInline className="aspect-[3/4] w-full object-cover" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.url} alt={p.label} className="aspect-[3/4] w-full object-cover" />
                )}
                <div className="flex items-center justify-between px-3 py-2">
                  <span className="text-xs font-semibold text-text-primary">{p.label}</span>
                  <span className="text-xs text-text-muted">{p.date}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyNote>No progress photos shared yet.</EmptyNote>
        )}
      </Card>

      <Card title="Recent PRs">
        {prs.length ? (
          <div className="flex flex-col gap-2.5">
            {prs.slice(0, 8).map((pr, i) => (
              <div key={i} className="flex items-center justify-between text-sm">
                <span className="font-semibold text-text-primary">
                  {gstr(pr, "exercise") || gstr(pr, "lift") || gstr(pr, "name") || "Lift"}
                </span>
                <span className="flex items-baseline gap-2">
                  <span className="font-bold text-primary">
                    {[
                      gnum(pr, "weight_lbs") != null ? `${gnum(pr, "weight_lbs")} lb` : gstr(pr, "value"),
                      gnum(pr, "reps") != null ? `× ${gnum(pr, "reps")}` : null,
                    ]
                      .filter(Boolean)
                      .join(" ") || "—"}
                  </span>
                  <span className="text-xs text-text-muted">
                    {fmtDate(gv(pr, "achieved_at") ?? gv(pr, "date") ?? gv(pr, "created_at"))}
                  </span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyNote>No personal records logged yet.</EmptyNote>
        )}
      </Card>
    </div>
  );
}

function WeightSparkline({ series }: { series: ClientDeepDive["weight"] }) {
  const pts = (series ?? [])
    .filter((p) => typeof p.weight_lbs === "number")
    .map((p) => ({ t: new Date(p.date).getTime(), w: p.weight_lbs as number }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);
  if (pts.length < 2) return null;
  const min = Math.min(...pts.map((p) => p.w));
  const max = Math.max(...pts.map((p) => p.w));
  const span = max - min || 1;
  const coords = pts.map((p, i) => {
    const x = (i / (pts.length - 1)) * 600;
    const y = 150 - ((p.w - min) / span) * 130 - 10;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg viewBox="0 0 600 160" preserveAspectRatio="none" className="mt-4 h-[140px] w-full">
      <polyline
        points={coords.join(" ")}
        fill="none"
        stroke="#f5f5f4"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ─── Plan ────────────────────────────────────────────────────────────────────

function PlanTab({ data, onBuildProgram }: { data: ClientDeepDive; onBuildProgram?: () => void }) {
  const program = data.program;
  const cycle = data.cycles?.[0];
  const [activeWeek, setActiveWeek] = useState(0);
  const [expandedDays, setExpandedDays] = useState<Set<string>>(new Set());

  const weeks = useMemo(() => {
    const raw = program?.weeks;
    return Array.isArray(raw) ? (raw as unknown as ProgramWeek[]) : [];
  }, [program]);

  const toggleDay = (key: string) =>
    setExpandedDays((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  if (!program) {
    return (
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <EmptyNote>No program assigned yet.</EmptyNote>
          {onBuildProgram ? (
            <button
              type="button"
              onClick={onBuildProgram}
              className="rounded-[10px] bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
            >
              Build program
            </button>
          ) : null}
        </div>
      </Card>
    );
  }

  const weekIndex = Math.min(activeWeek, Math.max(0, weeks.length - 1));
  const week = weeks[weekIndex];

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-text-primary">
              {gstr(program, "name") || "Untitled program"}
            </h3>
            {gv(program, "description") ? (
              <p className="mt-1 text-sm text-text-secondary">{gstr(program, "description")}</p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
              {weeks.length ? <span>{weeks.length} weeks</span> : null}
              {gnum(program, "sessions_per_week") != null ? (
                <span>{gstr(program, "sessions_per_week")} sessions / week</span>
              ) : null}
              {gv(program, "status") ? (
                <span className="capitalize">{prettify(gstr(program, "status"))}</span>
              ) : null}
            </div>
          </div>
          {onBuildProgram ? (
            <button
              type="button"
              onClick={onBuildProgram}
              className="shrink-0 rounded-[10px] bg-primary px-3.5 py-2 text-sm font-bold text-black transition hover:bg-primary-bright"
            >
              Edit plan
            </button>
          ) : null}
        </div>
        {cycle ? (
          <p className="mt-3 text-xs text-text-muted">
            Cycle {gstr(cycle, "cycle_number") || "—"} · {fmtDate(gv(cycle, "start_date"))} →{" "}
            {fmtDate(gv(cycle, "end_date"))}
          </p>
        ) : null}
      </Card>

      {weeks.length ? (
        <Card title="Program structure">
          <div className="mb-4 flex flex-wrap gap-1.5">
            {weeks.map((w, index) => (
              <button
                key={index}
                type="button"
                onClick={() => setActiveWeek(index)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  index === weekIndex
                    ? "bg-primary text-black"
                    : "bg-surface-muted text-text-secondary hover:text-text-primary"
                }`}
              >
                {w.label?.trim() || `Week ${w.week ?? index + 1}`}
              </button>
            ))}
          </div>

          {week ? (
            <div className="space-y-2">
              {week.status === "locked" || !week.workouts?.length ? (
                <EmptyNote>
                  Week {week.week ?? weekIndex + 1} unlocks after the client completes their check-in.
                </EmptyNote>
              ) : null}
              {(week.workouts ?? []).map((day, dayIndex) => {
                const dayKey = `${weekIndex}-${dayIndex}`;
                const isOpen = expandedDays.has(dayKey);
                const exerciseCount = day.exercises?.length ?? 0;
                return (
                  <div key={dayKey} className="rounded-lg border border-border-soft bg-surface-muted">
                    <button
                      type="button"
                      onClick={() => toggleDay(dayKey)}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
                    >
                      <div>
                        <p className="text-sm font-semibold text-text-primary">
                          {day.name?.trim() || `Day ${day.day ?? dayIndex + 1}`}
                        </p>
                        <p className="text-xs text-text-muted">
                          {exerciseCount} exercise{exerciseCount === 1 ? "" : "s"}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-text-muted">{isOpen ? "Hide" : "View"}</span>
                    </button>
                    {isOpen && exerciseCount ? (
                      <div className="border-t border-border-soft px-3 py-2">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="text-[11px] uppercase tracking-wide text-text-muted">
                              <th className="py-1 pr-3 font-semibold">Exercise</th>
                              <th className="py-1 pr-3 font-semibold">Sets</th>
                              <th className="py-1 font-semibold">Reps</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(day.exercises ?? []).map((exercise, exerciseIndex) => (
                              <tr key={exerciseIndex} className="border-t border-border-soft/60">
                                <td className="py-1.5 pr-3 text-text-primary">{exercise.name || "—"}</td>
                                <td className="py-1.5 pr-3 text-text-secondary">{exercise.sets || "—"}</td>
                                <td className="py-1.5 text-text-secondary">{exercise.reps || "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </Card>
      ) : (
        <Card>
          <EmptyNote>This program has no weeks defined yet.</EmptyNote>
        </Card>
      )}
    </div>
  );
}

// ─── Workouts ─────────────────────────────────────────────────────────────────

function WorkoutsTab({
  data,
  onAssignCardio,
  onBuildProgram,
}: {
  data: ClientDeepDive;
  onAssignCardio?: () => void;
  onBuildProgram?: () => void;
}) {
  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);

  const activities = useMemo(
    () =>
      buildClientWorkoutActivity({
        workouts: data.workouts,
        workout_logs: data.workout_logs,
        mobile: data.mobile,
        limit: 50,
      }),
    [data],
  );

  const selectedWorkout = useMemo(
    () => (selectedWorkoutId ? resolveClientWorkoutDetail(data, selectedWorkoutId) : null),
    [data, selectedWorkoutId],
  );

  const assignBar =
    onAssignCardio || onBuildProgram ? (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-text-muted">Logged sessions</p>
        <div className="flex flex-wrap gap-2">
          {onAssignCardio ? (
            <button
              type="button"
              onClick={onAssignCardio}
              className="inline-flex h-9 items-center rounded-full border border-primary/35 bg-primary/10 px-3.5 text-[13px] font-semibold text-primary transition hover:bg-primary/15"
            >
              Assign cardio
            </button>
          ) : null}
          {onBuildProgram ? (
            <button
              type="button"
              onClick={onBuildProgram}
              className="inline-flex h-9 items-center rounded-full border border-border-soft bg-surface-muted px-3.5 text-[13px] font-semibold text-text-secondary transition hover:text-text-primary"
            >
              Edit plan
            </button>
          ) : null}
        </div>
      </div>
    ) : null;

  if (selectedWorkout) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setSelectedWorkoutId(null)}
          className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-text-secondary transition hover:text-text-primary"
        >
          ← Back
        </button>
        <ClientWorkoutLogDetail detail={selectedWorkout} />
      </div>
    );
  }

  if (!activities.length) {
    return (
      <div>
        {assignBar}
        <Card>
          <EmptyNote>
            No workout sessions logged yet.
            {onAssignCardio
              ? " Assign cardio from here to put sessions on their plan."
              : null}
          </EmptyNote>
          {onAssignCardio ? (
            <button
              type="button"
              onClick={onAssignCardio}
              className="mt-4 inline-flex h-10 items-center rounded-full bg-primary px-4 text-[13px] font-semibold text-white transition hover:brightness-110"
            >
              Assign cardio
            </button>
          ) : null}
        </Card>
      </div>
    );
  }

  return (
    <div>
      {assignBar}
      <div className="space-y-2.5">
        {activities.map((item) => (
          <WorkoutListRow
            key={item.id}
            title={item.title}
            subtitle={[
              fmtDate(item.completedAt),
              item.durationMin ? `${item.durationMin} min` : null,
              item.setCount ? `${item.setCount} sets` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            source={item.source}
            selected={selectedWorkoutId === item.id}
            onClick={() => setSelectedWorkoutId((cur) => (cur === item.id ? null : item.id))}
          />
        ))}
      </div>
    </div>
  );
}

// ─── Messages ─────────────────────────────────────────────────────────────────

function MessagesTab({
  client,
  onOpenMessage,
}: {
  client: CohortClient;
  onOpenMessage?: (clientId: string) => void;
}) {
  return (
    <Card>
      <div className="flex flex-col items-start gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-primary-soft text-primary-soft-text">
          <MessageSquare size={20} />
        </div>
        <div>
          <p className="text-sm font-semibold text-text-primary">Direct messages</p>
          <p className="mt-1 text-sm text-text-secondary">
            {client.pending_message_preview
              ? `Latest: “${client.pending_message_preview}”`
              : "Open the shared inbox thread to message this client."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpenMessage?.(client.id)}
          className="rounded-[10px] bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
        >
          Open conversation
        </button>
      </div>
    </Card>
  );
}

// ─── Notes ────────────────────────────────────────────────────────────────────

function NotesTab({ data }: { data: ClientDeepDive }) {
  const intake = data.intake;
  const context = [
    { label: "Injuries / limitations", value: intake?.injuries?.trim() || null },
    { label: "What success looks like", value: intake?.motivation?.trim() || null },
  ].filter((c) => c.value);

  return (
    <div className="w-full space-y-4">
      <div className="flex items-center gap-3 rounded-xl border border-border-soft bg-surface p-3">
        <input
          disabled
          placeholder="Private coach notes are coming soon…"
          className="flex-1 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
        />
        <span className="inline-flex items-center gap-1.5 text-xs text-text-faint">
          <Lock size={12} /> Coach only
        </span>
      </div>
      <p className="text-xs text-text-muted">
        Freeform coach notes aren&apos;t stored yet. Context below is pulled from the client&apos;s
        intake brief.
      </p>

      {context.length ? (
        context.map((c) => (
          <div key={c.label} className="rounded-xl border border-border-soft bg-surface p-4">
            <p className="text-[10.5px] font-bold uppercase tracking-wide text-text-muted">
              {c.label}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
              {c.value}
            </p>
          </div>
        ))
      ) : (
        <Card>
          <EmptyNote>No intake context recorded for this client yet.</EmptyNote>
        </Card>
      )}
    </div>
  );
}

// ─── Activity ─────────────────────────────────────────────────────────────────

type ActivityEntry = { text: string; iso: string; cat: string };

const ACTIVITY_FILTERS = ["All", "Workouts", "Check-ins", "Billing", "Coaching"] as const;
type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

function ActivityTab({ client, data }: { client: CohortClient; data: ClientDeepDive }) {
  const [filter, setFilter] = useState<ActivityFilter>("All");

  const entries = useMemo(() => {
    const out: ActivityEntry[] = [];
    for (const a of buildClientWorkoutActivity({
      workouts: data.workouts,
      workout_logs: data.workout_logs,
      mobile: data.mobile,
      limit: 25,
    })) {
      out.push({ text: `Completed ${a.title}`, iso: a.completedAt, cat: "Workouts" });
    }
    for (const c of data.weekly_check_ins ?? []) {
      const iso = checkinDateIso(c);
      if (iso) out.push({ text: "Submitted a check-in", iso, cat: "Check-ins" });
    }
    const paidAt = client.launch_billing?.launch_paid_at;
    if (paidAt) out.push({ text: "Payment succeeded", iso: paidAt, cat: "Billing" });
    if (client.created_at) out.push({ text: "Joined coaching", iso: client.created_at, cat: "Coaching" });
    return out
      .filter((e) => Number.isFinite(new Date(e.iso).getTime()))
      .sort((a, b) => new Date(b.iso).getTime() - new Date(a.iso).getTime());
  }, [client, data]);

  const filtered = filter === "All" ? entries : entries.filter((e) => e.cat === filter);

  return (
    <div className="w-full">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {ACTIVITY_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filter === f
                ? "bg-primary text-black"
                : "bg-surface-muted text-text-secondary hover:text-text-primary"
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {filtered.length ? (
        <div>
          {filtered.map((e, i) => (
            <div key={`${e.iso}-${i}`} className="flex gap-3.5">
              <div className="flex shrink-0 flex-col items-center">
                <span className="mt-1 h-2.5 w-2.5 rounded-full bg-primary" />
                {i < filtered.length - 1 ? <span className="w-px flex-1 bg-border-soft" /> : null}
              </div>
              <div className="flex-1 pb-5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm text-text-secondary">{e.text}</p>
                  <span className="text-[10px] font-bold uppercase tracking-wide text-text-faint">
                    {e.cat}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-text-faint">{fmtDate(e.iso)}</p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Card>
          <EmptyNote>No activity in this category yet.</EmptyNote>
        </Card>
      )}
    </div>
  );
}
