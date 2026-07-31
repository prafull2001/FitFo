"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Megaphone,
  RotateCcw,
  Users,
  User,
  Video,
  X,
} from "lucide-react";

import { CoachPrivateCallOverlay } from "@/components/calls/CoachPrivateCallOverlay";
import {
  createCoachLiveSession,
  fetchCohort,
  fetchCoachLiveCallNotes,
  fetchCoachLiveSessions,
  fetchScheduledCalls,
  processCoachLiveNotes,
  reannounceCoachLiveSession,
  startScheduledCall,
  updateCoachLiveSession,
  type CohortClient,
  type CoachLiveCallNotes,
  type CoachLiveSession,
  type ScheduledCall,
} from "@/lib/coachingApi";
import { DASHBOARD } from "./dashboardTheme";

type AnnounceAudience = "community" | "app";
type Modal = "start" | "pickClient" | "schedule" | null;

/** Shared with CallsPanel studio — keep hub / modals / studio visually one system. */
const cardStyle = {
  borderColor: DASHBOARD.border,
  background: DASHBOARD.card,
} as const;

const inputStyle = {
  borderColor: DASHBOARD.borderStrong,
  background: DASHBOARD.cardAlt,
  color: DASHBOARD.text,
} as const;

const iconChipStyle = {
  background: DASHBOARD.grayBg,
  color: DASHBOARD.textSecondary,
} as const;

const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-[9px] px-5 py-2.5 text-[14px] font-bold text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";
const btnGhost =
  "inline-flex items-center justify-center gap-1.5 rounded-[9px] border px-3.5 py-2 text-[13px] font-bold transition disabled:opacity-50";
const btnIcon =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] transition hover:bg-white/10";
const btnQuiet =
  "inline-flex items-center justify-center gap-1.5 rounded-[8px] px-2.5 py-2 text-[12px] font-semibold transition hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60 disabled:opacity-50";
const sectionHeading = "m-0 text-[15px] font-bold tracking-tight";
const fieldLabel =
  "mb-2 block text-[12px] font-bold uppercase tracking-[0.1em]";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalInputValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultStartLocal(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  return toLocalInputValue(d);
}

/** Split a `datetime-local` value into its date and time halves. */
export function splitLocalInputValue(value: string): { date: string; time: string } {
  const [date = "", time = ""] = (value || "").split("T");
  return { date, time };
}

export function joinLocalInputValue(date: string, time: string): string {
  return `${date}T${time || "18:00"}`;
}

export function dateKeyOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse a `YYYY-MM-DD` key as a *local* midnight date (not UTC). */
export function dateFromKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
}

/**
 * Six weeks of days covering `monthStart`, Sunday-first, so the calendar grid
 * never changes height between months.
 */
export function buildMonthGrid(monthStart: Date): Date[] {
  const first = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const day = new Date(start);
    day.setDate(start.getDate() + i);
    return day;
  });
}

/** Selectable times, every 30 minutes across a realistic coaching day. */
export const TIME_SLOTS: string[] = Array.from({ length: 36 }, (_, i) => {
  const minutes = 5 * 60 + i * 30; // 05:00 → 22:30
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
});

function formatTimeLabel(time: string): string {
  const [h = 0, m = 0] = time.split(":").map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"] as const;

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatWhenShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function clientDisplayName(c: CohortClient): string {
  return (c.preferred_name || c.name || c.username || "Client").trim() || "Client";
}

function clientFirstName(c: CohortClient): string {
  const full = clientDisplayName(c);
  return full.split(/\s+/)[0] || full;
}

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function isOneOnOneEligible(c: CohortClient): boolean {
  if (!c.profile_id) return false;
  if ((c.client_type || "").toLowerCase() === "community") return false;
  const status = (c.status || "").toLowerCase();
  if (status === "paused" || status === "churned" || status === "inactive") return false;
  return true;
}

/**
 * "Up next" spans both call models: community live sessions and the 1:1
 * appointments booked over in Schedule. A coach should not have to check two
 * screens to know what is coming.
 */
type UpNextItem =
  | { kind: "live"; at: string; session: CoachLiveSession }
  | { kind: "oneToOne"; at: string; call: ScheduledCall };

const OPEN_SCHEDULED = new Set(["pending", "confirmed"]);

/** Open 1:1s that have not already finished, soonest first. */
function pickUpcomingOneToOnes(calls: ScheduledCall[]): ScheduledCall[] {
  const now = Date.now();
  return calls
    .filter((c) => OPEN_SCHEDULED.has(String(c.status)))
    .filter((c) => {
      const start = new Date(c.scheduled_start_at).getTime();
      if (Number.isNaN(start)) return false;
      return start + (c.duration_minutes || 30) * 60_000 >= now;
    })
    .sort(
      (a, b) =>
        new Date(a.scheduled_start_at).getTime() -
        new Date(b.scheduled_start_at).getTime(),
    );
}

function pickUpcomingScheduled(sessions: CoachLiveSession[]): CoachLiveSession[] {
  const now = Date.now();
  return sessions
    .filter((s) => (s.status || "").toLowerCase() === "scheduled")
    .map((s) => {
      const at = s.scheduled_start_at ? new Date(s.scheduled_start_at).getTime() : NaN;
      return { s, at };
    })
    .filter((x) => Number.isFinite(x.at) && x.at >= now - 60_000)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.s);
}

function notesStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "transcribing":
      return "Transcribing…";
    case "cleaning":
      return "Cleaning notes…";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    default:
      return "No notes yet";
  }
}

type Props = {
  coachId: string;
  notesRefreshKey: number;
  /** Open live studio (title / public / HD) without going live yet. */
  onOpenCommunityStudio: (opts?: { title?: string; isPublic?: boolean }) => void;
  /** Jump to Schedule, where a 1:1 is rescheduled or cancelled. */
  onNavigateToSchedule?: () => void;
};

export function CallsHub({
  notesRefreshKey,
  onOpenCommunityStudio,
  onNavigateToSchedule,
}: Props) {
  const [modal, setModal] = useState<Modal>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const modalTriggerRef = useRef<HTMLElement | null>(null);

  const [scheduled, setScheduled] = useState<CoachLiveSession[]>([]);
  const [scheduledLoading, setScheduledLoading] = useState(true);
  const [oneToOnes, setOneToOnes] = useState<ScheduledCall[]>([]);
  const [oneToOnesLoading, setOneToOnesLoading] = useState(true);
  /** A 1:1 appointment being turned into a live ring from this screen. */
  const [ringingScheduled, setRingingScheduled] = useState<ScheduledCall | null>(
    null,
  );
  const [schedActionId, setSchedActionId] = useState<string | null>(null);
  const [reannounceNote, setReannounceNote] = useState<string | null>(null);

  const [recent, setRecent] = useState<CoachLiveCallNotes[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);
  const [notesBusyId, setNotesBusyId] = useState<string | null>(null);

  const [people, setPeople] = useState<CohortClient[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(true);
  const [pickQuery, setPickQuery] = useState("");

  const [privateClient, setPrivateClient] = useState<CohortClient | null>(null);

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [schedTitle, setSchedTitle] = useState("Community call");
  const [schedWhen, setSchedWhen] = useState(defaultStartLocal);
  const [schedAudience, setSchedAudience] = useState<AnnounceAudience>("community");
  const [schedSaving, setSchedSaving] = useState(false);
  const [schedError, setSchedError] = useState<string | null>(null);
  /** First of the month the calendar grid is showing. */
  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const loadScheduled = useCallback(async () => {
    try {
      const payload = await fetchCoachLiveSessions();
      setScheduled(pickUpcomingScheduled(payload.sessions ?? []));
    } catch {
      setScheduled([]);
    } finally {
      setScheduledLoading(false);
    }
  }, []);

  const loadOneToOnes = useCallback(async () => {
    try {
      const payload = await fetchScheduledCalls();
      setOneToOnes(pickUpcomingOneToOnes(payload.calls ?? []));
    } catch {
      // The rail still has value with just live sessions; stay quiet.
      setOneToOnes([]);
    } finally {
      setOneToOnesLoading(false);
    }
  }, []);

  const loadRecent = useCallback(async () => {
    setRecentError(null);
    try {
      const data = await fetchCoachLiveCallNotes(12);
      setRecent(data.sessions || []);
    } catch (err) {
      setRecentError(err instanceof Error ? err.message : "Could not load recent calls.");
    } finally {
      setRecentLoading(false);
    }
  }, []);

  const loadPeople = useCallback(async () => {
    try {
      const page = await fetchCohort({ limit: 100, offset: 0, with_leads: false });
      setPeople((page.clients ?? []).filter(isOneOnOneEligible));
    } catch {
      setPeople([]);
    } finally {
      setPeopleLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadScheduled();
    void loadOneToOnes();
    void loadRecent();
    void loadPeople();
  }, [loadScheduled, loadOneToOnes, loadRecent, loadPeople]);

  useEffect(() => {
    void loadRecent();
  }, [notesRefreshKey, loadRecent]);

  /** Both call models on one timeline, soonest first. */
  const upNext = useMemo<UpNextItem[]>(() => {
    const items: UpNextItem[] = [
      ...scheduled
        .filter((s) => s.scheduled_start_at)
        .map((s) => ({
          kind: "live" as const,
          at: String(s.scheduled_start_at),
          session: s,
        })),
      ...oneToOnes.map((c) => ({
        kind: "oneToOne" as const,
        at: c.scheduled_start_at,
        call: c,
      })),
    ];
    return items.sort(
      (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
    );
  }, [scheduled, oneToOnes]);

  const upNextLoading = scheduledLoading || oneToOnesLoading;

  useEffect(() => {
    const pending = recent.some((s) =>
      ["queued", "transcribing", "cleaning"].includes(String(s.transcript_status || "")),
    );
    if (!pending) return;
    const id = window.setInterval(() => void loadRecent(), 8000);
    return () => window.clearInterval(id);
  }, [recent, loadRecent]);

  useEffect(() => {
    if (!modal) {
      if (privateClient) return;
      modalTriggerRef.current?.focus();
      modalTriggerRef.current = null;
      return;
    }
    if (!modalTriggerRef.current && document.activeElement instanceof HTMLElement) {
      modalTriggerRef.current = document.activeElement;
    }
    const frame = window.requestAnimationFrame(() => {
      const target = modalRef.current?.querySelector<HTMLElement>(
        "[data-modal-initial-focus], [autofocus], button:not([disabled]), input:not([disabled])",
      );
      target?.focus();
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setModal(null);
        return;
      }
      if (event.key !== "Tab" || !modalRef.current) return;
      const focusable = Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => !element.hasAttribute("hidden"));
      if (focusable.length === 0) {
        event.preventDefault();
        modalRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
    };
  }, [modal, privateClient]);

  const filteredPeople = useMemo(() => {
    const q = pickQuery.trim().toLowerCase();
    if (!q) return people;
    return people.filter((c) => {
      const hay = [
        c.name,
        c.preferred_name,
        c.username,
        c.email,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [people, pickQuery]);

  const peoplePreview = useMemo(() => people.slice(0, 6), [people]);

  // ── schedule modal: calendar derivations ──────────────────────────────────
  const { date: schedDateKey, time: schedTime } = useMemo(
    () => splitLocalInputValue(schedWhen),
    [schedWhen],
  );

  const monthDays = useMemo(() => buildMonthGrid(calMonth), [calMonth]);

  /** Existing upcoming calls bucketed by day, so busy days show a marker. */
  const scheduledByDay = useMemo(() => {
    const map = new Map<string, CoachLiveSession[]>();
    for (const item of scheduled) {
      if (!item.scheduled_start_at) continue;
      const when = new Date(item.scheduled_start_at);
      if (Number.isNaN(when.getTime())) continue;
      const key = dateKeyOf(when);
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [scheduled]);

  /** Other calls already on the chosen day — excludes the one being edited. */
  const callsOnSelectedDay = useMemo(
    () =>
      (scheduledByDay.get(schedDateKey) ?? []).filter(
        (item) => item.id !== editingSessionId,
      ),
    [editingSessionId, schedDateKey, scheduledByDay],
  );

  const selectedDateLabel = useMemo(() => {
    if (!schedDateKey) return "";
    return dateFromKey(schedDateKey).toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
  }, [schedDateKey]);

  const todayKey = dateKeyOf(new Date());

  const setSchedDate = (key: string) => {
    setSchedWhen(joinLocalInputValue(key, schedTime));
    setSchedError(null);
  };

  const setSchedTime = (time: string) => {
    setSchedWhen(joinLocalInputValue(schedDateKey, time));
    setSchedError(null);
  };

  const shiftMonth = (delta: number) =>
    setCalMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));

  const closeModal = () => setModal(null);

  const openPrivateCall = (client: CohortClient) => {
    setPrivateClient(client);
    setModal(null);
    setPickQuery("");
  };

  /** Jump the grid to the month holding `value` so the selection is visible. */
  const focusMonthFor = (value: string) => {
    const { date } = splitLocalInputValue(value);
    if (!date) return;
    const d = dateFromKey(date);
    setCalMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  };

  const openScheduleCreate = () => {
    const when = defaultStartLocal();
    setEditingSessionId(null);
    setSchedTitle("Community call");
    setSchedWhen(when);
    setSchedAudience("community");
    setSchedError(null);
    focusMonthFor(when);
    setModal("schedule");
  };

  const openScheduleEdit = (item: CoachLiveSession) => {
    const when = item.scheduled_start_at
      ? toLocalInputValue(new Date(item.scheduled_start_at))
      : defaultStartLocal();
    setEditingSessionId(item.id);
    setSchedTitle(item.title?.trim() || "Community call");
    setSchedWhen(when);
    setSchedAudience(item.is_public ? "app" : "community");
    setSchedError(null);
    focusMonthFor(when);
    setModal("schedule");
  };

  const scheduleCall = async () => {
    const start = new Date(schedWhen);
    if (Number.isNaN(start.getTime())) {
      setSchedError("Pick a valid date and time.");
      return;
    }
    if (start.getTime() < Date.now() - 60_000) {
      setSchedError("Pick a time in the future.");
      return;
    }
    const cleanTitle = schedTitle.trim() || "Community call";
    const isPublic = schedAudience === "app";
    setSchedSaving(true);
    setSchedError(null);
    try {
      if (editingSessionId) {
        await updateCoachLiveSession(editingSessionId, {
          title: cleanTitle,
          scheduled_start_at: start.toISOString(),
          status: "scheduled",
          is_public: isPublic,
        });
      } else {
        await createCoachLiveSession({
          title: cleanTitle,
          scheduled_start_at: start.toISOString(),
          is_public: isPublic,
        });
      }
      setModal(null);
      setEditingSessionId(null);
      setSchedTitle("Community call");
      setSchedWhen(defaultStartLocal());
      setSchedAudience("community");
      setScheduledLoading(true);
      await loadScheduled();
    } catch (err) {
      setSchedError(err instanceof Error ? err.message : "Could not schedule the call.");
    } finally {
      setSchedSaving(false);
    }
  };

  const cancelScheduled = async (item: CoachLiveSession) => {
    if (
      !window.confirm(
        "Cancel this upcoming call? It will no longer show for the selected audience.",
      )
    ) {
      return;
    }
    setSchedActionId(item.id);
    try {
      await updateCoachLiveSession(item.id, { status: "cancelled" });
      await loadScheduled();
    } catch (err) {
      setSchedError(err instanceof Error ? err.message : "Could not cancel the call.");
    } finally {
      setSchedActionId(null);
    }
  };

  const reannounceScheduled = async (item: CoachLiveSession) => {
    setSchedActionId(item.id);
    setReannounceNote(null);
    try {
      const result = await reannounceCoachLiveSession(item.id);
      const n = result.recipients ?? result.tokens ?? 0;
      const scope = result.is_public ? "FitFo users" : "community clients";
      setReannounceNote(`Sent to ${n} ${scope}`);
      window.setTimeout(() => setReannounceNote(null), 4000);
    } catch (err) {
      setSchedError(err instanceof Error ? err.message : "Could not reannounce the call.");
    } finally {
      setSchedActionId(null);
    }
  };

  const retryNotes = async (sessionId: string) => {
    setNotesBusyId(sessionId);
    try {
      await processCoachLiveNotes(sessionId);
      await loadRecent();
    } catch (err) {
      setRecentError(err instanceof Error ? err.message : "Could not reprocess notes.");
    } finally {
      setNotesBusyId(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1180px] pb-16">
      {privateClient ? (
        <CoachPrivateCallOverlay
          clientId={privateClient.id}
          open
          peerLabel={clientDisplayName(privateClient)}
          cohortClient={privateClient}
          returnFocusTarget={modalTriggerRef.current}
          onClose={() => setPrivateClient(null)}
        />
      ) : null}

      {/* Starting from here still goes through the appointment, so the row
          records started_at and links the private call it spawned. */}
      {ringingScheduled ? (
        <CoachPrivateCallOverlay
          open
          clientId={ringingScheduled.client_id}
          peerLabel={ringingScheduled.client_name?.trim() || "Client"}
          mediaMode={ringingScheduled.media_mode === "audio" ? "audio" : "video"}
          cohortClient={
            people.find((c) => c.id === ringingScheduled.client_id) ?? null
          }
          startCall={async () => {
            const res = await startScheduledCall(ringingScheduled.id);
            return res.call;
          }}
          onClose={() => {
            setRingingScheduled(null);
            void loadOneToOnes();
          }}
        />
      ) : null}

      {/* Primary call actions */}
      <div
        className="mb-8 flex flex-col gap-4 rounded-xl border p-5 sm:flex-row sm:items-center sm:justify-between"
        style={cardStyle}
      >
        <div>
          <h2
            className="m-0 text-[19px] font-bold leading-tight tracking-tight"
            style={{ color: DASHBOARD.text }}
          >
            Start or schedule
          </h2>
          <p
            className="mt-1 text-[13.5px] leading-relaxed"
            style={{ color: DASHBOARD.textSecondary }}
          >
            Start any call now, or schedule a community one. Book a 1-on-1 over
            in Schedule.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setModal("start")}
            className={btnPrimary}
            style={{ background: DASHBOARD.accent }}
          >
            <Video size={16} />
            Start call
          </button>
          <button
            type="button"
            onClick={openScheduleCreate}
            className={btnGhost}
            style={{
              borderColor: DASHBOARD.borderStrong,
              background: DASHBOARD.elevated,
              color: DASHBOARD.text,
            }}
          >
            <CalendarDays size={15} />
            Schedule community call
          </button>
        </div>
      </div>

      {/* Up next */}
      <section className="mb-8">
        <h3 className={`${sectionHeading} mb-3.5`} style={{ color: DASHBOARD.text }}>
          Up next
        </h3>

        {schedError && !modal ? (
          <p role="alert" className="mb-3 text-sm text-red-300">{schedError}</p>
        ) : null}
        {reannounceNote ? (
          <p className="mb-3 text-sm font-semibold" style={{ color: DASHBOARD.green }}>
            {reannounceNote}
          </p>
        ) : null}

        {upNextLoading ? (
          <p className="text-sm" style={{ color: DASHBOARD.textMuted }}>
            Loading upcoming…
          </p>
        ) : upNext.length === 0 ? (
          <p className="py-1 text-sm" style={{ color: DASHBOARD.textMuted }}>
            No calls scheduled.
          </p>
        ) : (
          <div className="flex flex-wrap gap-3.5">
            {upNext.map((entry) => {
              if (entry.kind === "oneToOne") {
                const call = entry.call;
                const pending = call.status === "pending";
                const who = call.client_name?.trim() || "Client";
                return (
                  <div
                    key={`1v1-${call.id}`}
                    className="flex min-w-[230px] flex-1 flex-col gap-3.5 rounded-xl border p-5"
                    style={cardStyle}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl"
                        style={iconChipStyle}
                      >
                        <User size={17} />
                      </span>
                      <span
                        className="text-[13px] font-medium"
                        style={{ color: DASHBOARD.textSecondary }}
                      >
                        {formatWhen(call.scheduled_start_at)}
                      </span>
                    </div>
                    <div>
                      <div
                        className="mb-0.5 text-[15px] font-bold tracking-tight"
                        style={{ color: DASHBOARD.text }}
                      >
                        {who}
                      </div>
                      <div
                        className="text-[12.5px]"
                        style={{ color: DASHBOARD.textFaint }}
                      >
                        {call.duration_minutes} min · 1-on-1
                        {pending ? " · waiting on client" : ""}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {call.can_start && !pending ? (
                        <button
                          type="button"
                          onClick={() => setRingingScheduled(call)}
                          className={btnPrimary}
                          style={{ background: DASHBOARD.accent }}
                        >
                          <Video size={14} />
                          Start
                        </button>
                      ) : (
                        <span
                          className="text-[12.5px] font-semibold"
                          style={{ color: DASHBOARD.yellow }}
                        >
                          Waiting on {who.split(" ")[0]}
                        </span>
                      )}
                      {/* Reschedule and cancel live in Schedule so there is one
                          place that owns an appointment's lifecycle. */}
                      {onNavigateToSchedule ? (
                        <button
                          type="button"
                          onClick={onNavigateToSchedule}
                          className={btnQuiet}
                          style={{ color: DASHBOARD.textSecondary }}
                        >
                          <CalendarDays size={14} />
                          Manage in Schedule
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              }

              const item = entry.session;
              const busy = schedActionId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex min-w-[230px] flex-1 flex-col gap-3.5 rounded-xl border p-5"
                  style={cardStyle}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl"
                      style={iconChipStyle}
                    >
                      <Users size={17} />
                    </span>
                    <span className="text-[13px] font-medium" style={{ color: DASHBOARD.textSecondary }}>
                      {formatWhen(item.scheduled_start_at)}
                    </span>
                  </div>
                  <div>
                    <div className="mb-0.5 text-[15px] font-bold tracking-tight" style={{ color: DASHBOARD.text }}>
                      {item.title?.trim() || "Community call"}
                    </div>
                    <div className="text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
                      {item.is_public ? "Whole app" : "Community"} · Live session
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCommunityStudio({
                          title: item.title?.trim() || "Community call",
                          isPublic: Boolean(item.is_public),
                        })
                      }
                      className={btnPrimary}
                      style={{ background: DASHBOARD.accent }}
                    >
                      <Video size={14} />
                      Start
                    </button>
                    <button
                      type="button"
                      onClick={() => openScheduleEdit(item)}
                      className={btnQuiet}
                      style={{ color: DASHBOARD.textSecondary }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void reannounceScheduled(item)}
                      className={btnQuiet}
                      style={{ color: DASHBOARD.textSecondary }}
                    >
                      {busy ? <Loader2 size={14} className="animate-spin" /> : <Megaphone size={14} />}
                      Notify again
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void cancelScheduled(item)}
                      className={btnQuiet}
                      style={{ color: DASHBOARD.red }}
                    >
                      <X size={14} />
                      Cancel
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent + People */}
      <div className="flex flex-wrap items-start gap-5">
        <section
          className="min-w-[280px] flex-[1_1_470px] rounded-xl border px-5 pb-2 pt-5 sm:px-6 sm:pt-6"
          style={cardStyle}
        >
          <div className="mb-1 flex items-center justify-between gap-2">
            <h3 className={sectionHeading} style={{ color: DASHBOARD.text }}>
              Recent
            </h3>
            <button
              type="button"
              onClick={() => {
                setRecentLoading(true);
                void loadRecent();
              }}
              className="rounded-[9px] border px-2.5 py-1 text-[11px] font-bold"
              style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
            >
              Refresh
            </button>
          </div>
          <p className="mb-3 text-[12.5px] leading-relaxed" style={{ color: DASHBOARD.textMuted }}>
            Call recordings and notes appear here after a live session.
          </p>
          {recentLoading && recent.length === 0 ? (
            <p className="py-6 text-sm" style={{ color: DASHBOARD.textMuted }}>
              Loading…
            </p>
          ) : null}
          {recentError ? <p className="mb-2 text-sm text-red-300">{recentError}</p> : null}
          {!recentLoading && recent.length === 0 ? (
            <p className="py-6 text-sm" style={{ color: DASHBOARD.textMuted }}>
              Ended lives show up here with summaries.
            </p>
          ) : null}
          <div>
            {recent.map((session) => {
              const open = expandedNoteId === session.id;
              const status = String(session.transcript_status || "none");
              const when = session.ended_at || session.started_at || session.created_at;
              return (
                <div
                  key={session.id}
                  className="border-b py-3.5"
                  style={{ borderColor: DASHBOARD.borderSubtle }}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={iconChipStyle}
                    >
                      <Video size={17} />
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpandedNoteId(open ? null : session.id)}
                      aria-expanded={open}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-[14px] font-bold" style={{ color: DASHBOARD.text }}>
                        {session.title || "Live coaching"}
                      </p>
                      <p className="mt-0.5 text-[12px]" style={{ color: DASHBOARD.textFaint }}>
                        {formatWhenShort(when)} · {notesStatusLabel(status)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCommunityStudio({
                          title: session.title?.trim() || "Live coaching",
                          isPublic: Boolean(session.is_public),
                        })
                      }
                      className={btnGhost}
                      style={{
                        borderColor: DASHBOARD.borderStrong,
                        background: DASHBOARD.elevated,
                        color: DASHBOARD.textSecondary,
                      }}
                    >
                      <RotateCcw size={13} />
                      Start again
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 pl-[52px]">
                    {session.replay_url ? (
                      <a
                        href={session.replay_url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-[9px] border px-2.5 py-1 text-[11px] font-bold"
                        style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.accentSoft }}
                      >
                        Video library
                      </a>
                    ) : null}
                    {session.recording_url ? (
                      <a
                        href={session.recording_url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-[9px] border px-2.5 py-1 text-[11px] font-bold"
                        style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
                      >
                        Audio
                      </a>
                    ) : null}
                    {(status === "failed" || status === "none") &&
                    (session.recording_url || session.replay_url) ? (
                      <button
                        type="button"
                        disabled={notesBusyId === session.id}
                        onClick={() => void retryNotes(session.id)}
                        className="rounded-[9px] px-2.5 py-1 text-[11px] font-bold text-black disabled:opacity-50"
                        style={{ background: DASHBOARD.accent }}
                      >
                        {notesBusyId === session.id ? "…" : "Generate notes"}
                      </button>
                    ) : null}
                  </div>
                  {session.transcript_summary && !open ? (
                    <p
                      className="mt-2 line-clamp-2 pl-[52px] text-[12px] leading-relaxed"
                      style={{ color: DASHBOARD.textSecondary }}
                    >
                      {session.transcript_summary}
                    </p>
                  ) : null}
                  {open ? (
                    <div
                      className="mt-3 space-y-3 border-t pt-3 pl-[52px]"
                      style={{ borderColor: DASHBOARD.borderSubtle }}
                    >
                      {session.transcript_error ? (
                        <p className="text-xs text-red-300">{session.transcript_error}</p>
                      ) : null}
                      {session.transcript_summary ? (
                        <div>
                          <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                            Summary
                          </p>
                          <p className="text-sm leading-relaxed" style={{ color: DASHBOARD.text }}>
                            {session.transcript_summary}
                          </p>
                        </div>
                      ) : null}
                      {(session.transcript_key_points || []).length ? (
                        <div>
                          <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                            Key points
                          </p>
                          <ul
                            className="list-disc space-y-1 pl-4 text-sm"
                            style={{ color: DASHBOARD.textSecondary }}
                          >
                            {(session.transcript_key_points || []).map((point) => (
                              <li key={point}>{point}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {(session.transcript_action_items || []).length ? (
                        <div>
                          <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                            Action items
                          </p>
                          <ul
                            className="list-disc space-y-1 pl-4 text-sm"
                            style={{ color: DASHBOARD.textSecondary }}
                          >
                            {(session.transcript_action_items || []).map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {session.transcript_clean ? (
                        <div>
                          <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                            Cleaned transcript
                          </p>
                          <p
                            className="max-h-56 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed"
                            style={{ color: DASHBOARD.textSecondary }}
                          >
                            {session.transcript_clean}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>

        <section
          className="min-w-[240px] flex-[1_1_300px] rounded-xl border p-5 sm:p-6"
          style={cardStyle}
        >
          <h3 className={sectionHeading} style={{ color: DASHBOARD.text }}>
            Call a client
          </h3>
          {peopleLoading ? (
            <p className="mt-5 text-sm" style={{ color: DASHBOARD.textMuted }}>
              Loading…
            </p>
          ) : peoplePreview.length === 0 ? (
            <p className="mt-5 text-sm" style={{ color: DASHBOARD.textMuted }}>
              Linked 1:1 clients appear here for a quick call.
            </p>
          ) : (
            <>
              <div className="mt-5 grid grid-cols-3 gap-x-1.5 gap-y-4">
                {peoplePreview.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => openPrivateCall(c)}
                    aria-label={`Call ${clientDisplayName(c)}`}
                    className="flex flex-col items-center gap-2 rounded-xl px-1 py-2 transition hover:bg-white/[0.04]"
                  >
                    <span
                      className="flex h-11 w-11 items-center justify-center rounded-full text-[13px] font-bold"
                      style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                    >
                      {initialsFrom(clientDisplayName(c))}
                    </span>
                    <span
                      className="max-w-[76px] truncate text-[13px] font-semibold"
                      style={{ color: DASHBOARD.textSecondary }}
                    >
                      {clientFirstName(c)}
                    </span>
                  </button>
                ))}
              </div>
              {people.length > 6 ? (
                <button
                  type="button"
                  onClick={() => {
                    setPickQuery("");
                    setModal("pickClient");
                  }}
                  className={`${btnGhost} mt-5 h-11 w-full`}
                  style={{
                    borderColor: DASHBOARD.borderStrong,
                    background: "rgba(255,255,255,0.06)",
                    color: DASHBOARD.text,
                  }}
                >
                  See all ({people.length})
                </button>
              ) : null}
            </>
          )}
        </section>
      </div>

      {/* Modals */}
      {modal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`calls-${modal}-title`}
            tabIndex={-1}
            className={`w-full rounded-2xl border shadow-2xl ${
              modal === "schedule"
                ? "max-h-[92vh] max-w-[880px] overflow-y-auto p-0"
                : "max-w-[440px] p-6"
            }`}
            style={{ ...cardStyle, color: DASHBOARD.text }}
          >
            {modal === "start" ? (
              <>
                <div className="mb-5 flex items-start justify-between gap-3">
                  <div>
                    <h2
                      id="calls-start-title"
                      className="m-0 text-[18px] font-bold tracking-tight"
                    >
                      Start a call
                    </h2>
                    <p className="mt-1 text-[13.5px]" style={{ color: DASHBOARD.textSecondary }}>
                      How do you want to connect?
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    className={btnIcon}
                    style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    data-modal-initial-focus
                    onClick={() => {
                      setPickQuery("");
                      setModal("pickClient");
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left transition hover:bg-white/[0.03]"
                    style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
                  >
                    <span
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
                      style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                    >
                      <User size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-bold">1-on-1</span>
                      <span className="mt-0.5 block text-[12.5px]" style={{ color: DASHBOARD.textSecondary }}>
                        Call one client privately
                      </span>
                    </span>
                    <ChevronRight size={18} style={{ color: DASHBOARD.textFaint }} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeModal();
                      onOpenCommunityStudio();
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left transition hover:bg-white/[0.03]"
                    style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
                  >
                    <span
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
                      style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                    >
                      <Users size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-bold">Community call</span>
                      <span className="mt-0.5 block text-[12.5px]" style={{ color: DASHBOARD.textSecondary }}>
                        Go live with your whole group
                      </span>
                    </span>
                    <ChevronRight size={18} style={{ color: DASHBOARD.textFaint }} />
                  </button>
                </div>
              </>
            ) : null}

            {modal === "pickClient" ? (
              <>
                <div className="mb-4 flex items-start justify-between gap-3">
                  <div>
                    <h2
                      id="calls-pickClient-title"
                      className="m-0 text-[18px] font-bold tracking-tight"
                    >
                      Choose a client
                    </h2>
                    <p className="mt-1 text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
                      Start a 1-on-1 call now
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    className={btnIcon}
                    style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
                <input
                  data-modal-initial-focus
                  value={pickQuery}
                  onChange={(e) => setPickQuery(e.target.value)}
                  aria-label="Search clients"
                  placeholder="Search clients"
                  autoFocus
                  className="mb-3 h-11 w-full rounded-[9px] border px-3.5 text-[14px] outline-none placeholder:text-[#8a8a94] focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
                  style={inputStyle}
                />
                <div className="flex max-h-[352px] flex-col gap-0.5 overflow-auto">
                  {filteredPeople.length === 0 ? (
                    <p className="px-3 py-8 text-center text-sm" style={{ color: DASHBOARD.textMuted }}>
                      No matching clients.
                    </p>
                  ) : (
                    filteredPeople.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => openPrivateCall(c)}
                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.04]"
                      >
                        <span
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[12px] font-bold"
                          style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                        >
                          {initialsFrom(clientDisplayName(c))}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-bold">
                            {clientDisplayName(c)}
                          </span>
                          {c.username ? (
                            <span className="block text-[12px]" style={{ color: DASHBOARD.textFaint }}>
                              @{c.username}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </>
            ) : null}

            {modal === "schedule" ? (
              <>
                <div
                  className="flex items-start justify-between gap-3 border-b px-6 py-5"
                  style={{ borderColor: DASHBOARD.border }}
                >
                  <div>
                    <h2
                      id="calls-schedule-title"
                      className="m-0 text-[19px] font-bold tracking-tight"
                    >
                      {editingSessionId
                        ? "Edit community call"
                        : "Schedule a community call"}
                    </h2>
                    <p className="mt-1 text-[13.5px]" style={{ color: DASHBOARD.textSecondary }}>
                      Pick a date and time, then choose who gets the announcement.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-modal-initial-focus
                    onClick={closeModal}
                    className={btnIcon}
                    style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="grid gap-0 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                  {/* ── Calendar ── */}
                  <div
                    className="border-b px-6 py-5 md:border-b-0 md:border-r"
                    style={{ borderColor: DASHBOARD.border }}
                  >
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => shiftMonth(-1)}
                        className={btnIcon}
                        style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                        aria-label="Previous month"
                      >
                        <ChevronLeft size={18} />
                      </button>
                      <p className="m-0 text-[15px] font-bold">
                        {calMonth.toLocaleDateString(undefined, {
                          month: "long",
                          year: "numeric",
                        })}
                      </p>
                      <button
                        type="button"
                        onClick={() => shiftMonth(1)}
                        className={btnIcon}
                        style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                        aria-label="Next month"
                      >
                        <ChevronRight size={18} />
                      </button>
                    </div>

                    <div
                      className="mb-1.5 grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase tracking-[0.08em]"
                      style={{ color: DASHBOARD.textFaint }}
                    >
                      {WEEKDAY_LABELS.map((label, i) => (
                        <span key={`${label}-${i}`} className="py-1">
                          {label}
                        </span>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-1">
                      {monthDays.map((day) => {
                        const key = dateKeyOf(day);
                        const inMonth = day.getMonth() === calMonth.getMonth();
                        const isSelected = key === schedDateKey;
                        const isToday = key === todayKey;
                        const isPast = key < todayKey;
                        const busy = (scheduledByDay.get(key) ?? []).length > 0;
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={isPast}
                            onClick={() => setSchedDate(key)}
                            aria-label={day.toLocaleDateString(undefined, {
                              weekday: "long",
                              month: "long",
                              day: "numeric",
                            })}
                            aria-pressed={isSelected}
                            className="relative flex h-11 flex-col items-center justify-center rounded-[10px] border text-[13.5px] font-bold transition disabled:cursor-not-allowed"
                            style={{
                              borderColor: isSelected
                                ? "rgba(255,90,20,0.55)"
                                : isToday
                                  ? DASHBOARD.borderStrong
                                  : "transparent",
                              background: isSelected
                                ? DASHBOARD.accentMutedBg
                                : busy && inMonth
                                  ? DASHBOARD.cardAlt
                                  : "transparent",
                              color: isPast
                                ? DASHBOARD.textFaint
                                : inMonth
                                  ? DASHBOARD.text
                                  : DASHBOARD.textMuted,
                              opacity: isPast ? 0.4 : 1,
                            }}
                          >
                            {day.getDate()}
                            {/* Dot marks a day that already has a call booked. */}
                            {busy ? (
                              <span
                                className="absolute bottom-1.5 h-1 w-1 rounded-full"
                                style={{
                                  background: isSelected
                                    ? DASHBOARD.accentSoft
                                    : DASHBOARD.textMuted,
                                }}
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>

                    <p
                      id="scheduled-call-time-label"
                      className={`mt-5 ${fieldLabel}`}
                      style={{ color: DASHBOARD.textFaint }}
                    >
                      Time
                    </p>
                    <div
                      role="group"
                      aria-labelledby="scheduled-call-time-label"
                      className="grid max-h-[168px] grid-cols-4 gap-1.5 overflow-y-auto pr-1"
                    >
                      {TIME_SLOTS.map((slot) => {
                        const active = slot === schedTime;
                        return (
                          <button
                            key={slot}
                            type="button"
                            onClick={() => setSchedTime(slot)}
                            aria-pressed={active}
                            className="rounded-[9px] border py-2 text-[12.5px] font-bold transition"
                            style={{
                              borderColor: active
                                ? "rgba(255,90,20,0.55)"
                                : DASHBOARD.borderStrong,
                              background: active ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
                              color: active ? DASHBOARD.text : DASHBOARD.textSecondary,
                            }}
                          >
                            {formatTimeLabel(slot)}
                          </button>
                        );
                      })}
                    </div>
                    <label
                      className="mt-2.5 flex items-center gap-2 text-[12px]"
                      style={{ color: DASHBOARD.textMuted }}
                    >
                      Or set exactly
                      <input
                        type="time"
                        value={schedTime}
                        onChange={(e) => setSchedTime(e.target.value)}
                        className="h-9 flex-1 rounded-[9px] border px-3 text-[13px] outline-none"
                        style={{ ...inputStyle, colorScheme: "dark" }}
                      />
                    </label>
                  </div>

                  {/* ── Details ── */}
                  <div className="flex flex-col px-6 py-5">
                    <label
                      htmlFor="scheduled-call-title"
                      className={fieldLabel}
                      style={{ color: DASHBOARD.textFaint }}
                    >
                      Title
                    </label>
                    <input
                      id="scheduled-call-title"
                      value={schedTitle}
                      onChange={(e) => setSchedTitle(e.target.value)}
                      placeholder="e.g. Sunday reset"
                      maxLength={200}
                      className="mb-4 h-11 w-full rounded-[9px] border px-3.5 text-[14px] outline-none placeholder:text-[#8a8a94] focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
                      style={inputStyle}
                    />

                    <p
                      id="scheduled-call-audience-label"
                      className={fieldLabel}
                      style={{ color: DASHBOARD.textFaint }}
                    >
                      Announce to
                    </p>
                    <div
                      role="group"
                      aria-labelledby="scheduled-call-audience-label"
                      className="mb-4 grid grid-cols-2 gap-2"
                    >
                      {(
                        [
                          {
                            id: "community" as const,
                            label: "Community",
                            hint: "Your clients only",
                          },
                          { id: "app" as const, label: "Whole app", hint: "Everyone on FitFo" },
                        ] as const
                      ).map((opt) => {
                        const active = schedAudience === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSchedAudience(opt.id)}
                            aria-pressed={active}
                            className="rounded-xl border px-3.5 py-3 text-left transition"
                            style={{
                              borderColor: active
                                ? "rgba(255,90,20,0.55)"
                                : DASHBOARD.borderStrong,
                              background: active ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
                              color: DASHBOARD.text,
                            }}
                          >
                            <span className="block text-[14px] font-bold">{opt.label}</span>
                            <span
                              className="mt-0.5 block text-[11.5px]"
                              style={{ color: DASHBOARD.textMuted }}
                            >
                              {opt.hint}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Chosen slot, spelled out so there's no am/pm guesswork. */}
                    <div
                      className="mb-4 rounded-xl border px-4 py-3.5"
                      style={{
                        borderColor: DASHBOARD.borderStrong,
                        background: DASHBOARD.cardAlt,
                      }}
                    >
                      <p
                        className="m-0 text-[11px] font-bold uppercase tracking-[0.1em]"
                        style={{ color: DASHBOARD.textFaint }}
                      >
                        Selected
                      </p>
                      <p className="mt-1.5 m-0 text-[15px] font-bold">
                        {selectedDateLabel || "Pick a date"}
                      </p>
                      <p
                        className="mt-0.5 m-0 text-[13.5px]"
                        style={{ color: DASHBOARD.textSecondary }}
                      >
                        {schedTime ? formatTimeLabel(schedTime) : "Pick a time"}
                      </p>
                    </div>

                    {callsOnSelectedDay.length > 0 ? (
                      <div className="mb-4">
                        <p
                          className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em]"
                          style={{ color: DASHBOARD.textFaint }}
                        >
                          Already on this day
                        </p>
                        <div className="flex flex-col gap-1.5">
                          {callsOnSelectedDay.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-center gap-2.5 rounded-[9px] border px-3 py-2"
                              style={{
                                borderColor: DASHBOARD.borderStrong,
                                background: DASHBOARD.cardAlt,
                              }}
                            >
                              <CalendarDays
                                size={14}
                                style={{ color: DASHBOARD.textMuted }}
                                className="shrink-0"
                              />
                              <span className="min-w-0 flex-1 truncate text-[13px] font-bold">
                                {item.title?.trim() || "Community call"}
                              </span>
                              <span
                                className="shrink-0 text-[12px]"
                                style={{ color: DASHBOARD.textMuted }}
                              >
                                {new Date(item.scheduled_start_at as string).toLocaleTimeString(
                                  undefined,
                                  { hour: "numeric", minute: "2-digit" },
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {schedError ? (
                      <p role="alert" className="mb-3 text-sm text-red-300">{schedError}</p>
                    ) : null}

                    <div className="mt-auto flex flex-col gap-2 pt-1">
                      <button
                        type="button"
                        disabled={schedSaving}
                        onClick={() => void scheduleCall()}
                        className={`${btnPrimary} w-full`}
                        style={{ background: DASHBOARD.accent }}
                      >
                        {schedSaving ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <Check size={16} />
                        )}
                        {editingSessionId ? "Update call" : "Schedule call"}
                      </button>
                      <button
                        type="button"
                        onClick={closeModal}
                        className={`${btnGhost} w-full`}
                        style={{
                          borderColor: DASHBOARD.borderStrong,
                          color: DASHBOARD.textSecondary,
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );

}
