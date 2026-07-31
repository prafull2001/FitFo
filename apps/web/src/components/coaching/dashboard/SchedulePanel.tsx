"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Pencil,
  Video,
  X,
} from "lucide-react";

import { CoachPrivateCallOverlay } from "@/components/calls/CoachPrivateCallOverlay";
import {
  cancelScheduledCall,
  fetchScheduledCalls,
  startScheduledCall,
  updateScheduledCall,
  type CohortClient,
  type ScheduledCall,
} from "@/lib/coachingApi";
import { DASHBOARD } from "./dashboardTheme";
import { ScheduleCallModal, friendlyScheduleError } from "./ScheduleCallModal";

const cardStyle = {
  borderColor: DASHBOARD.border,
  background: DASHBOARD.card,
} as const;

const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-[9px] px-4 py-2.5 text-[14px] font-bold text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";
const btnGhost =
  "inline-flex items-center justify-center gap-1.5 rounded-[9px] border px-3 py-1.5 text-[12.5px] font-bold transition disabled:opacity-50";
const btnIcon =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border transition hover:bg-white/10 disabled:opacity-40";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function dateKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

/** 6 rows x 7 days covering the month, padded with neighbouring days. */
function buildMonthGrid(monthStart: Date): Date[] {
  const first = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1);
  const gridStart = new Date(first);
  gridStart.setDate(1 - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    return d;
  });
}

type ScheduleView = "week" | "month";

const VIEW_OPTIONS: { key: ScheduleView; label: string }[] = [
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
];

/** Pixels per hour in the week time grid. 24h => 1272px of scrollable day. */
const HOUR_HEIGHT = 53;
/** Width of the hour-label gutter down the left of the week grid. */
const TIME_GUTTER_PX = 52;
/** Where the grid scrolls to on open, so the morning is in view but 6am is reachable. */
const INITIAL_SCROLL_HOUR = 7;
/** Clicks and drags snap to this, so a slot lands on a time worth saying aloud. */
const SLOT_MINUTES = 15;

const HOURS = Array.from({ length: 24 }, (_, i) => i);

function hourLabel(hour: number): string {
  if (hour === 0) return "";
  const suffix = hour < 12 ? "AM" : "PM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display} ${suffix}`;
}

/** Minutes from local midnight, used to place an event in the time grid. */
function minutesIntoDay(iso: string): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 0;
  return d.getHours() * 60 + d.getMinutes();
}

/** Sunday to Saturday for the week containing `anchor`. */
export function buildWeekDays(anchor: Date): Date[] {
  const weekStart = new Date(anchor);
  weekStart.setDate(anchor.getDate() - anchor.getDay());
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    return d;
  });
}

/** Parse a `YYYY-MM-DD` key as a local date, not UTC. */
function dateFromKey(key: string): Date {
  return new Date(`${key}T00:00:00`);
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function formatDayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function endTimeLabel(call: ScheduledCall): string {
  const start = new Date(call.scheduled_start_at);
  if (Number.isNaN(start.getTime())) return "";
  const end = new Date(start.getTime() + call.duration_minutes * 60_000);
  return end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

type StatusTone = { label: string; color: string; background: string };

function statusTone(call: ScheduledCall): StatusTone {
  switch (call.status) {
    case "pending":
      return {
        label: "Waiting on client",
        color: DASHBOARD.yellow,
        background: DASHBOARD.yellowBg,
      };
    case "confirmed":
      return {
        label: call.requires_approval ? "Confirmed" : "Booked",
        color: DASHBOARD.green,
        background: DASHBOARD.greenBg,
      };
    case "declined":
      return { label: "Declined", color: DASHBOARD.red, background: DASHBOARD.redBg };
    case "cancelled":
      return { label: "Cancelled", color: DASHBOARD.gray, background: DASHBOARD.grayBg };
    case "completed":
      return { label: "Done", color: DASHBOARD.blue, background: DASHBOARD.blueBg };
    default:
      return { label: call.status, color: DASHBOARD.gray, background: DASHBOARD.grayBg };
  }
}

function isOpen(call: ScheduledCall): boolean {
  return call.status === "pending" || call.status === "confirmed";
}

export interface SchedulePanelProps {
  clients: CohortClient[];
  /** Opened with a client preselected (e.g. deep link from the inbox). */
  initialClientId?: string | null;
  onInitialClientHandled?: () => void;
  /** Lets the shell refresh the "waiting on client" nav badge. */
  onPendingCountChange?: (count: number) => void;
}

/**
 * Schedule - the coach's 1:1 call calendar.
 *
 * Month grid on the left for "what does my week look like", agenda on the right
 * for the selected day, and an Upcoming rail so nothing needing a response gets
 * lost. Booking uses the same modal the inbox thread opens.
 */
export function SchedulePanel({
  clients,
  initialClientId,
  onInitialClientHandled,
  onPendingCountChange,
}: SchedulePanelProps) {
  const [calls, setCalls] = useState<ScheduledCall[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [view, setView] = useState<ScheduleView>("week");
  const gridRef = useRef<HTMLDivElement | null>(null);
  // Drives the "now" line. Re-ticks every minute so it does not drift.
  const [nowMinutes, setNowMinutes] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });
  const [monthStart, setMonthStart] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selectedKey, setSelectedKey] = useState(() => dateKeyOf(new Date()));

  const [modalOpen, setModalOpen] = useState(false);
  const [presetClientId, setPresetClientId] = useState<string | null>(null);
  const [presetStartAt, setPresetStartAt] = useState<string | null>(null);
  /** Call being dragged to a new slot, with the grab offset in minutes. */
  const [dragging, setDragging] = useState<{
    call: ScheduledCall;
    grabOffsetMinutes: number;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<{
    dayKey: string;
    startMinutes: number;
  } | null>(null);
  /** Mirror of dragPreview: the release handler must not read stale state. */
  const dragPreviewRef = useRef<{ dayKey: string; startMinutes: number } | null>(
    null,
  );
  /**
   * A drag ends with a click on the block. By then the drag state is already
   * cleared, so without this flag every move would also open the edit modal.
   */
  const didDragRef = useRef(false);
  const [editing, setEditing] = useState<ScheduledCall | null>(null);
  const [ringing, setRinging] = useState<ScheduledCall | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchScheduledCalls();
      setCalls(res.calls ?? []);
      setError(null);
    } catch (err) {
      setError(friendlyScheduleError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll so a client's accept/decline lands without a manual refresh.
  useEffect(() => {
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!initialClientId) return;
    setPresetClientId(initialClientId);
    setEditing(null);
    setModalOpen(true);
    onInitialClientHandled?.();
  }, [initialClientId, onInitialClientHandled]);

  const pendingCount = useMemo(
    () => calls.filter((c) => c.status === "pending").length,
    [calls],
  );

  useEffect(() => {
    onPendingCountChange?.(pendingCount);
  }, [pendingCount, onPendingCountChange]);

  const openByDay = useMemo(() => {
    const map = new Map<string, ScheduledCall[]>();
    for (const call of calls) {
      if (!isOpen(call)) continue;
      const when = new Date(call.scheduled_start_at);
      if (Number.isNaN(when.getTime())) continue;
      const key = dateKeyOf(when);
      map.set(key, [...(map.get(key) ?? []), call]);
    }
    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          new Date(a.scheduled_start_at).getTime() -
          new Date(b.scheduled_start_at).getTime(),
      );
    }
    return map;
  }, [calls]);

  const selectedDayCalls = openByDay.get(selectedKey) ?? [];

  const upcoming = useMemo(() => {
    const floor = Date.now() - 60 * 60_000;
    return calls
      .filter((c) => isOpen(c) && new Date(c.scheduled_start_at).getTime() >= floor)
      .sort(
        (a, b) =>
          new Date(a.scheduled_start_at).getTime() -
          new Date(b.scheduled_start_at).getTime(),
      )
      .slice(0, 8);
  }, [calls]);

  /**
   * Declines that have not been dealt with. A declined call drops out of the
   * calendar entirely, so without this a coach's Friday just quietly empties
   * and nothing says the client said no.
   */
  const declined = useMemo(() => {
    const floor = Date.now() - 14 * 24 * 60 * 60_000;
    return calls
      .filter((c) => c.status === "declined")
      .filter((c) => new Date(c.scheduled_start_at).getTime() >= floor)
      .sort(
        (a, b) =>
          new Date(b.scheduled_start_at).getTime() -
          new Date(a.scheduled_start_at).getTime(),
      )
      .slice(0, 5);
  }, [calls]);

  const grid = useMemo(() => buildMonthGrid(monthStart), [monthStart]);
  const todayKey = dateKeyOf(new Date());

  const weekDays = useMemo(
    () => buildWeekDays(dateFromKey(selectedKey)),
    [selectedKey],
  );

  /** Label above the grid, matching whatever range is on screen. */
  const periodLabel = useMemo(() => {
    if (view === "month") {
      return monthStart.toLocaleDateString(undefined, {
        month: "long",
        year: "numeric",
      });
    }
    const first = weekDays[0];
    const last = weekDays[6];
    const sameMonth = first.getMonth() === last.getMonth();
    const firstLabel = first.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
    const lastLabel = last.toLocaleDateString(undefined, {
      month: sameMonth ? undefined : "short",
      day: "numeric",
      year: "numeric",
    });
    return `${firstLabel} to ${lastLabel}`;
  }, [view, monthStart, selectedKey, weekDays]);

  /** Previous / next moves by whatever unit is on screen. */
  const shiftPeriod = (delta: number) => {
    if (view === "month") {
      setMonthStart(
        (prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1),
      );
      return;
    }
    const next = dateFromKey(selectedKey);
    next.setDate(next.getDate() + delta * 7);
    setSelectedKey(dateKeyOf(next));
    setMonthStart(new Date(next.getFullYear(), next.getMonth(), 1));
  };

  useEffect(() => {
    const id = setInterval(() => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    }, 60_000);
    return () => clearInterval(id);
  }, []);

  // Open the week on the working day rather than at midnight.
  useEffect(() => {
    if (view !== "week" || loading) return;
    const el = gridRef.current;
    if (el) el.scrollTop = INITIAL_SCROLL_HOUR * HOUR_HEIGHT;
  }, [view, loading]);

  // One place decides what a release means. Doing this on the column instead
  // would race the window listener that has to catch releases outside the grid,
  // and a drop could be silently swallowed depending on which ran first.
  useEffect(() => {
    if (!dragging) return;
    const finish = () => {
      const target = dragPreviewRef.current;
      const held = dragging;
      setDragging(null);
      setDragPreview(null);
      dragPreviewRef.current = null;
      if (target) {
        void commitDrag(held.call, target.dayKey, target.startMinutes);
      }
    };
    const abandon = () => {
      setDragging(null);
      setDragPreview(null);
      dragPreviewRef.current = null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") abandon();
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", abandon);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", abandon);
      window.removeEventListener("keydown", onKey);
    };
    // commitDrag is stable enough for this handler's lifetime (one drag).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  const goToToday = () => {
    const now = new Date();
    setMonthStart(new Date(now.getFullYear(), now.getMonth(), 1));
    setSelectedKey(dateKeyOf(now));
  };

  /** Minutes from midnight for a pointer y within a day column, snapped. */
  const minutesFromPointer = (clientY: number, column: HTMLElement): number => {
    const rect = column.getBoundingClientRect();
    const raw = ((clientY - rect.top) / HOUR_HEIGHT) * 60;
    const snapped = Math.round(raw / SLOT_MINUTES) * SLOT_MINUTES;
    return Math.max(0, Math.min(24 * 60 - SLOT_MINUTES, snapped));
  };

  /** Clicking empty space books that slot rather than "an hour from now". */
  const openSlot = (dayKey: string, minutes: number) => {
    const when = dateFromKey(dayKey);
    when.setMinutes(minutes);
    setSelectedKey(dayKey);
    setPresetClientId(null);
    setPresetStartAt(when.toISOString());
    setEditing(null);
    setModalOpen(true);
  };

  /** Commit a drag: same call, new start, everything else untouched. */
  const commitDrag = async (call: ScheduledCall, dayKey: string, minutes: number) => {
    const when = dateFromKey(dayKey);
    when.setMinutes(minutes);
    const iso = when.toISOString();
    if (iso === call.scheduled_start_at) return;
    setBusyId(call.id);
    setError(null);
    // Optimistic: the block should follow the cursor, not snap back and jump.
    setCalls((prev) =>
      prev.map((c) =>
        c.id === call.id ? { ...c, scheduled_start_at: iso } : c,
      ),
    );
    try {
      const updated = await updateScheduledCall(call.id, {
        scheduled_start_at: iso,
      });
      setCalls((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      // Reload first to undo the optimistic move, then report: load() clears
      // the error on success, so setting it beforehand would be wiped and the
      // drag would appear to have silently done nothing.
      await load();
      setError(friendlyScheduleError(err));
    } finally {
      setBusyId(null);
    }
  };

  const openNew = (clientId?: string | null) => {
    setPresetClientId(clientId ?? null);
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (call: ScheduledCall) => {
    setEditing(call);
    setPresetClientId(null);
    setModalOpen(true);
  };

  const doCancel = async (call: ScheduledCall) => {
    setBusyId(call.id);
    setError(null);
    try {
      const updated = await cancelScheduledCall(call.id);
      setCalls((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      setError(friendlyScheduleError(err));
    } finally {
      setBusyId(null);
    }
  };

  // The overlay does the actual ring via `startCall`, so the appointment row
  // and the live call stay linked server-side.
  const doStart = (call: ScheduledCall) => {
    setError(null);
    setRinging(call);
  };

  const renderCallRow = (call: ScheduledCall, opts?: { showDay?: boolean }) => {
    const tone = statusTone(call);
    const busy = busyId === call.id;
    return (
      <div
        key={call.id}
        className="flex flex-col gap-2.5 rounded-xl border p-3.5"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="m-0 truncate text-[14.5px] font-bold">
              {call.client_name?.trim() || "Client"}
            </p>
            <p
              className="m-0 mt-0.5 flex items-center gap-1.5 text-[12.5px]"
              style={{ color: DASHBOARD.textSecondary }}
            >
              <Clock size={12} />
              {opts?.showDay ? `${formatDayLabel(call.scheduled_start_at)}, ` : ""}
              {formatTime(call.scheduled_start_at)} to {endTimeLabel(call)}
            </p>
          </div>
          <span
            className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold"
            style={{ background: tone.background, color: tone.color }}
          >
            {tone.label}
          </span>
        </div>

        {call.title && call.title !== "Coaching call" ? (
          <p className="m-0 text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
            {call.title}
          </p>
        ) : null}
        {call.note ? (
          <p className="m-0 text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
            {call.note}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {call.can_start && call.status === "confirmed" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => doStart(call)}
              className={btnPrimary}
              style={{ background: DASHBOARD.accent }}
            >
              {busy ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Video size={14} />
              )}
              Start call
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => openEdit(call)}
            className={btnGhost}
            style={{ borderColor: DASHBOARD.border, color: DASHBOARD.textSecondary }}
          >
            <Pencil size={13} />
            Reschedule
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void doCancel(call)}
            className={btnGhost}
            style={{ borderColor: DASHBOARD.border, color: DASHBOARD.red }}
          >
            <X size={13} />
            Cancel
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
        style={cardStyle}
      >
        <div>
          <h2 className="m-0 text-[16px] font-bold tracking-tight">Schedule</h2>
          <p className="mt-1 text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
            {pendingCount > 0
              ? `${pendingCount} call${pendingCount === 1 ? "" : "s"} waiting on a client to confirm.`
              : "Book 1-on-1 video calls with your clients."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => openNew()}
          className={btnPrimary}
          style={{ background: DASHBOARD.accent }}
        >
          <CalendarPlus size={16} />
          Schedule a call
        </button>
      </div>

      {error ? (
        <p
          className="rounded-xl border px-4 py-3 text-[13px]"
          style={{ borderColor: DASHBOARD.border, color: DASHBOARD.red }}
        >
          {error}
        </p>
      ) : null}

      {loading ? (
        <div
          className="flex items-center justify-center rounded-2xl border py-16"
          style={cardStyle}
        >
          <Loader2 size={20} className="animate-spin" style={{ color: DASHBOARD.accent }} />
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-4">
            <div className="rounded-2xl border p-4" style={cardStyle}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="m-0 text-[14.5px] font-bold">{periodLabel}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    role="group"
                    aria-label="Calendar range"
                    className="mr-1 flex overflow-hidden rounded-[8px] border"
                    style={{ borderColor: DASHBOARD.border }}
                  >
                    {VIEW_OPTIONS.map((opt) => {
                      const active = view === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setView(opt.key)}
                          aria-pressed={active}
                          className="px-3 py-1.5 text-[12.5px] font-bold transition"
                          style={{
                            background: active
                              ? DASHBOARD.accentMutedBg
                              : "transparent",
                            color: active
                              ? DASHBOARD.accent
                              : DASHBOARD.textSecondary,
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => shiftPeriod(-1)}
                    className={btnIcon}
                    style={{ borderColor: DASHBOARD.border, color: DASHBOARD.textSecondary }}
                    aria-label={`Previous ${view}`}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={goToToday}
                    className={btnGhost}
                    style={{ borderColor: DASHBOARD.border, color: DASHBOARD.textSecondary }}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => shiftPeriod(1)}
                    className={btnIcon}
                    style={{ borderColor: DASHBOARD.border, color: DASHBOARD.textSecondary }}
                    aria-label={`Next ${view}`}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>

              {view === "month" ? (
                <>
              <div
                className="mb-1.5 grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase tracking-[0.08em]"
                style={{ color: DASHBOARD.textFaint }}
              >
                {WEEKDAYS.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {grid.map((day) => {
                  const key = dateKeyOf(day);
                  const dayCalls = openByDay.get(key) ?? [];
                  const inMonth = day.getMonth() === monthStart.getMonth();
                  const isSelected = key === selectedKey;
                  const isToday = key === todayKey;
                  const hasPending = dayCalls.some((c) => c.status === "pending");
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelectedKey(key)}
                      aria-pressed={isSelected}
                      aria-label={`${day.toDateString()}, ${dayCalls.length} call${
                        dayCalls.length === 1 ? "" : "s"
                      }`}
                      className="flex aspect-square flex-col items-center justify-center gap-1 rounded-[10px] border text-[13px] transition hover:bg-white/[0.05]"
                      style={{
                        borderColor: isSelected ? DASHBOARD.accent : "transparent",
                        background: isSelected
                          ? DASHBOARD.accentMutedBg
                          : isToday
                            ? DASHBOARD.grayBg
                            : "transparent",
                        color: inMonth ? DASHBOARD.text : DASHBOARD.textFaint,
                        opacity: inMonth ? 1 : 0.45,
                        fontWeight: isToday || isSelected ? 700 : 400,
                      }}
                    >
                      <span>{day.getDate()}</span>
                      {dayCalls.length > 0 ? (
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{
                            background: hasPending
                              ? DASHBOARD.yellow
                              : DASHBOARD.accentSoft,
                          }}
                        />
                      ) : (
                        <span className="h-1.5 w-1.5" />
                      )}
                    </button>
                  );
                })}
              </div>
                </>
              ) : null}

              {view === "week" ? (
                <div>
                  {/* Day headers stay put; only the hour grid below scrolls. */}
                  <div
                    className="grid border-b pb-2"
                    style={{
                      gridTemplateColumns: `${TIME_GUTTER_PX}px repeat(7, minmax(0,1fr))`,
                      borderColor: DASHBOARD.border,
                    }}
                  >
                    <span />
                    {weekDays.map((day) => {
                      const key = dateKeyOf(day);
                      const isToday = key === todayKey;
                      const isSelected = key === selectedKey;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setSelectedKey(key)}
                          aria-pressed={isSelected}
                          className="flex flex-col items-center gap-1 rounded-[8px] py-1 transition hover:bg-white/[0.05]"
                        >
                          <span
                            className="text-[10.5px] font-bold uppercase tracking-[0.08em]"
                            style={{
                              color: isToday
                                ? DASHBOARD.accent
                                : DASHBOARD.textFaint,
                            }}
                          >
                            {WEEKDAYS[day.getDay()]}
                          </span>
                          <span
                            className="flex h-8 w-8 items-center justify-center rounded-full text-[16px]"
                            style={{
                              background: isToday
                                ? DASHBOARD.accent
                                : isSelected
                                  ? DASHBOARD.accentMutedBg
                                  : "transparent",
                              color: isToday
                                ? "#000"
                                : isSelected
                                  ? DASHBOARD.accent
                                  : DASHBOARD.text,
                              fontWeight: isToday || isSelected ? 700 : 400,
                            }}
                          >
                            {day.getDate()}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div
                    ref={gridRef}
                    className="overflow-y-auto"
                    style={{ maxHeight: 520 }}
                  >
                    <div
                      className="relative grid"
                      style={{
                        gridTemplateColumns: `${TIME_GUTTER_PX}px repeat(7, minmax(0,1fr))`,
                        height: 24 * HOUR_HEIGHT,
                      }}
                    >
                      {/* Hour labels, sitting on their gridline. */}
                      <div className="relative">
                        {HOURS.map((h) => (
                          <span
                            key={h}
                            className="absolute right-2 -translate-y-1/2 text-[10.5px]"
                            style={{
                              top: h * HOUR_HEIGHT,
                              color: DASHBOARD.textFaint,
                            }}
                          >
                            {hourLabel(h)}
                          </span>
                        ))}
                      </div>

                      {weekDays.map((day) => {
                        const key = dateKeyOf(day);
                        const dayCalls = openByDay.get(key) ?? [];
                        const isToday = key === todayKey;
                        return (
                          <div
                            key={key}
                            className="relative border-l"
                            style={{
                              borderColor: DASHBOARD.border,
                              background: isToday
                                ? DASHBOARD.grayBg
                                : "transparent",
                            }}
                            onClick={(e) => {
                              // Only empty space books; a block stops its own click.
                              if (e.defaultPrevented) return;
                              openSlot(
                                key,
                                minutesFromPointer(
                                  e.clientY,
                                  e.currentTarget as HTMLElement,
                                ),
                              );
                            }}
                            onPointerMove={(e) => {
                              if (!dragging) return;
                              const at = minutesFromPointer(
                                e.clientY,
                                e.currentTarget as HTMLElement,
                              );
                              const next = {
                                dayKey: key,
                                startMinutes: Math.max(
                                  0,
                                  at - dragging.grabOffsetMinutes,
                                ),
                              };
                              const origin = minutesIntoDay(
                                dragging.call.scheduled_start_at,
                              );
                              const originKey = dateKeyOf(
                                new Date(dragging.call.scheduled_start_at),
                              );
                              if (
                                next.dayKey !== originKey ||
                                next.startMinutes !== origin
                              ) {
                                didDragRef.current = true;
                              }
                              dragPreviewRef.current = next;
                              setDragPreview(next);
                            }}
                          >
                            {HOURS.map((h) => (
                              <span
                                key={h}
                                className="pointer-events-none absolute left-0 w-full border-t"
                                style={{
                                  top: h * HOUR_HEIGHT,
                                  borderColor: DASHBOARD.border,
                                  opacity: 0.5,
                                }}
                              />
                            ))}

                            {isToday ? (
                              <span
                                className="pointer-events-none absolute left-0 z-20 w-full border-t-2"
                                style={{
                                  top: (nowMinutes / 60) * HOUR_HEIGHT,
                                  borderColor: DASHBOARD.red,
                                }}
                              />
                            ) : null}

                            {/* Conflict detection stops a coach double-booking,
                                so open calls never overlap and each block can
                                take the full column width. */}
                            {dayCalls.map((call) => {
                              const pending = call.status === "pending";
                              const isDragged = dragging?.call.id === call.id;
                              const previewed =
                                isDragged &&
                                dragPreview &&
                                dragPreview.dayKey === key
                                  ? dragPreview.startMinutes
                                  : null;
                              const startMinutes =
                                previewed ??
                                minutesIntoDay(call.scheduled_start_at);
                              // A dragged block hides in its old column so it
                              // does not appear twice while crossing days.
                              if (isDragged && dragPreview && dragPreview.dayKey !== key) {
                                return null;
                              }
                              const top = (startMinutes / 60) * HOUR_HEIGHT;
                              const height = Math.max(
                                24,
                                ((call.duration_minutes || 30) / 60) *
                                  HOUR_HEIGHT,
                              );
                              return (
                                <button
                                  key={call.id}
                                  type="button"
                                  onPointerDown={(e) => {
                                    // Left button only; let the browser keep
                                    // sending moves after the pointer leaves.
                                    if (e.button !== 0) return;
                                    const column = e.currentTarget
                                      .parentElement as HTMLElement | null;
                                    if (!column) return;
                                    const grabbedAt = minutesFromPointer(
                                      e.clientY,
                                      column,
                                    );
                                    setDragging({
                                      call,
                                      grabOffsetMinutes: Math.max(
                                        0,
                                        grabbedAt - startMinutes,
                                      ),
                                    });
                                    dragPreviewRef.current = {
                                      dayKey: key,
                                      startMinutes,
                                    };
                                    setDragPreview(dragPreviewRef.current);
                                  }}
                                  onClick={(e) => {
                                    // Stop the column beneath booking a slot.
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (didDragRef.current) {
                                      didDragRef.current = false;
                                      return;
                                    }
                                    setSelectedKey(key);
                                    openEdit(call);
                                  }}
                                  title={`${call.client_name?.trim() || "Client"} · ${formatTime(
                                    call.scheduled_start_at,
                                  )} to ${endTimeLabel(call)} · drag to move`}
                                  className="absolute left-0.5 right-0.5 z-10 flex cursor-grab flex-col overflow-hidden rounded-[6px] border-l-[3px] px-1.5 py-1 text-left leading-tight transition hover:brightness-125 active:cursor-grabbing"
                                  style={{
                                    top,
                                    height,
                                    opacity: isDragged ? 0.75 : 1,
                                    background: pending
                                      ? DASHBOARD.yellowBg
                                      : DASHBOARD.accentMutedBg,
                                    borderColor: pending
                                      ? DASHBOARD.yellow
                                      : DASHBOARD.accent,
                                    color: pending
                                      ? DASHBOARD.yellow
                                      : DASHBOARD.accent,
                                  }}
                                >
                                  <span className="truncate text-[11.5px] font-bold">
                                    {call.client_name?.trim() || "Client"}
                                  </span>
                                  {height > 34 ? (
                                    <span className="truncate text-[10.5px] opacity-90">
                                      {formatTime(call.scheduled_start_at)}
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="rounded-2xl border p-4" style={cardStyle}>
              <div className="mb-3 flex items-center gap-2">
                <CalendarDays size={15} style={{ color: DASHBOARD.accentSoft }} />
                <p className="m-0 text-[14.5px] font-bold">
                  {dateFromKey(selectedKey).toLocaleDateString(undefined, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                  })}
                </p>
              </div>
              {selectedDayCalls.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="m-0 text-[13px]" style={{ color: DASHBOARD.textFaint }}>
                    Nothing booked this day.
                  </p>
                  <button
                    type="button"
                    onClick={() => openNew()}
                    className={`${btnGhost} mt-3`}
                    style={{
                      borderColor: DASHBOARD.border,
                      color: DASHBOARD.textSecondary,
                    }}
                  >
                    <CalendarPlus size={13} />
                    Schedule a call
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {selectedDayCalls.map((call) => renderCallRow(call))}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
          {declined.length > 0 ? (
            <div
              className="rounded-2xl border p-4"
              style={{ borderColor: DASHBOARD.red, background: DASHBOARD.card }}
            >
              <div className="mb-3 flex items-center gap-2">
                <X size={15} style={{ color: DASHBOARD.red }} />
                <p className="m-0 text-[14.5px] font-bold">Needs rebooking</p>
              </div>
              <div className="space-y-2.5">
                {declined.map((call) => (
                  <div
                    key={call.id}
                    className="rounded-xl border p-3"
                    style={{
                      borderColor: DASHBOARD.border,
                      background: DASHBOARD.cardAlt,
                    }}
                  >
                    <p className="m-0 truncate text-[14px] font-bold">
                      {call.client_name?.trim() || "Client"}
                    </p>
                    <p
                      className="m-0 mt-0.5 text-[12.5px]"
                      style={{ color: DASHBOARD.textSecondary }}
                    >
                      Declined {formatDayLabel(call.scheduled_start_at)},{" "}
                      {formatTime(call.scheduled_start_at)}
                    </p>
                    {call.decline_reason ? (
                      <p
                        className="m-0 mt-1 text-[12.5px] italic"
                        style={{ color: DASHBOARD.textFaint }}
                      >
                        &ldquo;{call.decline_reason}&rdquo;
                      </p>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => openNew(call.client_id)}
                      className={`${btnGhost} mt-2.5`}
                      style={{
                        borderColor: DASHBOARD.border,
                        color: DASHBOARD.text,
                      }}
                    >
                      <CalendarPlus size={13} />
                      Find another time
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="rounded-2xl border p-4" style={cardStyle}>
            <div className="mb-3 flex items-center gap-2">
              <Check size={15} style={{ color: DASHBOARD.accentSoft }} />
              <p className="m-0 text-[14.5px] font-bold">Upcoming</p>
            </div>
            {upcoming.length === 0 ? (
              <p
                className="m-0 py-8 text-center text-[13px]"
                style={{ color: DASHBOARD.textFaint }}
              >
                No calls coming up.
              </p>
            ) : (
              <div className="space-y-2.5">
                {upcoming.map((call) => renderCallRow(call, { showDay: true }))}
              </div>
            )}
          </div>
          </div>
        </div>
      )}

      <ScheduleCallModal
        open={modalOpen}
        clients={clients}
        presetClientId={presetClientId}
        presetStartAt={presetStartAt}
        editing={editing}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
          setPresetClientId(null);
          setPresetStartAt(null);
        }}
        onSaved={(saved) => {
          setCalls((prev) => {
            const exists = prev.some((c) => c.id === saved.id);
            return exists
              ? prev.map((c) => (c.id === saved.id ? saved : c))
              : [...prev, saved];
          });
          const when = new Date(saved.scheduled_start_at);
          if (!Number.isNaN(when.getTime())) {
            setMonthStart(new Date(when.getFullYear(), when.getMonth(), 1));
            setSelectedKey(dateKeyOf(when));
          }
        }}
      />

      {ringing ? (
        <CoachPrivateCallOverlay
          open
          clientId={ringing.client_id}
          peerLabel={ringing.client_name?.trim() || "Client"}
          mediaMode={ringing.media_mode === "audio" ? "audio" : "video"}
          cohortClient={clients.find((c) => c.id === ringing.client_id) ?? null}
          startCall={async () => {
            const res = await startScheduledCall(ringing.id);
            return res.call;
          }}
          onClose={() => {
            setRinging(null);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}
