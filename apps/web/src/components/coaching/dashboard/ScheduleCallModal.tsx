"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";

import {
  CoachingApiError,
  scheduleCall,
  updateScheduledCall,
  type CohortClient,
  type ScheduledCall,
} from "@/lib/coachingApi";
import { DASHBOARD } from "./dashboardTheme";

const DURATION_CHOICES = [15, 30, 45, 60, 90, 120] as const;

/** e.g. "EDT" for whichever zone this browser is in. */
function localZoneAbbrev(): string {
  try {
    const parts = new Intl.DateTimeFormat(undefined, {
      timeZoneName: "short",
    }).formatToParts(new Date());
    return parts.find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
}

/**
 * The chosen slot as the client would read it. Returns null when we do not
 * know their zone or it matches the coach's, so the hint only appears when it
 * is actually telling you something.
 */
function clientLocalTime(
  date: string,
  time: string,
  clientTimezone?: string | null,
): string | null {
  const tz = (clientTimezone || "").trim();
  if (!tz) return null;
  const start = new Date(`${date}T${time}`);
  if (Number.isNaN(start.getTime())) return null;
  try {
    const here = start.toLocaleString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      weekday: "short",
    });
    const there = start.toLocaleString(undefined, {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
      weekday: "short",
      timeZoneName: "short",
    });
    return here === there.replace(/\s+\S+$/, "") ? null : there;
  } catch {
    // An unrecognised IANA zone should not break booking.
    return null;
  }
}

const cardStyle = {
  borderColor: DASHBOARD.border,
  background: DASHBOARD.card,
} as const;

const inputStyle = {
  borderColor: DASHBOARD.borderStrong,
  background: DASHBOARD.cardAlt,
  color: DASHBOARD.text,
} as const;

const fieldLabel = "mb-2 block text-[12px] font-bold uppercase tracking-[0.1em]";
const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-[9px] px-5 py-2.5 text-[14px] font-bold text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";
const btnGhost =
  "inline-flex items-center justify-center gap-1.5 rounded-[9px] border px-3.5 py-2 text-[13px] font-bold transition disabled:opacity-50";
const btnIcon =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] transition hover:bg-white/10";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toDateInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toTimeInput(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Tomorrow at 6:00 PM local, matching the community-call default. */
function defaultStart(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  return d;
}

function clientDisplayName(c: CohortClient): string {
  return (c.preferred_name || c.name || c.username || "Client").trim() || "Client";
}

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

/** A client can take a 1:1 only once they've linked a FitFo app account. */
export function isSchedulable(c: CohortClient): boolean {
  if (!c.profile_id) return false;
  if ((c.client_type || "").toLowerCase() === "community") return false;
  const status = (c.status || "").toLowerCase();
  if (status === "paused" || status === "churned" || status === "inactive") return false;
  return true;
}

/** Turn an API error code into copy a coach can act on. */
export function friendlyScheduleError(err: unknown): string {
  const code = err instanceof CoachingApiError ? err.code : "";
  switch (code) {
    case "slot_conflict":
      return "That window clashes with something already on your calendar. Pick another time.";
    case "start_in_past":
      return "Pick a time in the future.";
    case "client_not_linked":
      return "This client hasn't linked their FitFo app account yet, so they can't take a call.";
    case "invalid_duration":
      return "Pick a length between 5 minutes and 8 hours.";
    case "call_not_open":
      return "That call is no longer open.";
    case "call_already_started":
      return "That call has already started.";
    case "awaiting_client_approval":
      return "Waiting on the client to confirm this time.";
    default:
      return err instanceof CoachingApiError
        ? err.message
        : "Could not schedule the call. Try again.";
  }
}

export interface ScheduleCallModalProps {
  open: boolean;
  /** Roster used by the picker. Ignored when `presetClientId` is set. */
  clients: CohortClient[];
  /** Skip the picker and book for this client (e.g. opened from a DM thread). */
  presetClientId?: string | null;
  /** Display name for a preset client that is not in `clients`. */
  presetClientName?: string | null;
  /** ISO start to open on, e.g. the slot the coach clicked in the week grid. */
  presetStartAt?: string | null;
  /** Pass an existing call to edit/reschedule it instead of booking a new one. */
  editing?: ScheduledCall | null;
  onClose: () => void;
  onSaved: (call: ScheduledCall) => void;
}

/**
 * Book (or reschedule) a 1:1 call with one client.
 *
 * Shared by the Schedule screen and the inbox thread so "schedule straight from
 * the inbox" and "schedule from the calendar" are literally the same form.
 */
export function ScheduleCallModal({
  open,
  clients,
  presetClientId,
  presetClientName,
  presetStartAt,
  editing,
  onClose,
  onSaved,
}: ScheduleCallModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  const [clientId, setClientId] = useState<string>("");
  const [query, setQuery] = useState("");
  const [date, setDate] = useState(() => toDateInput(defaultStart()));
  const [time, setTime] = useState(() => toTimeInput(defaultStart()));
  const [duration, setDuration] = useState<number>(30);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [needsApproval, setNeedsApproval] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const eligible = useMemo(() => clients.filter(isSchedulable), [clients]);

  // Reset the form each time the modal opens so a stale draft never leaks in.
  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    setQuery("");
    if (editing) {
      const when = new Date(editing.scheduled_start_at);
      const valid = !Number.isNaN(when.getTime());
      setClientId(editing.client_id);
      setDate(toDateInput(valid ? when : defaultStart()));
      setTime(toTimeInput(valid ? when : defaultStart()));
      setDuration(editing.duration_minutes || 30);
      setTitle(editing.title === "Coaching call" ? "" : editing.title || "");
      setNote(editing.note || "");
      setNeedsApproval(Boolean(editing.requires_approval));
      return;
    }
    // A slot clicked on the calendar is a stronger signal than "an hour from
    // now", so it wins when present.
    const presetStart = presetStartAt ? new Date(presetStartAt) : null;
    const start =
      presetStart && !Number.isNaN(presetStart.getTime())
        ? presetStart
        : defaultStart();
    setClientId(presetClientId || "");
    setDate(toDateInput(start));
    setTime(toTimeInput(start));
    setDuration(30);
    setTitle("");
    setNote("");
    setNeedsApproval(true);
  }, [open, editing, presetClientId, presetStartAt]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    modalRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const selected = useMemo(
    () => clients.find((c) => c.id === clientId) ?? null,
    [clients, clientId],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return eligible;
    return eligible.filter((c) =>
      clientDisplayName(c).toLowerCase().includes(q) ||
      (c.email || "").toLowerCase().includes(q),
    );
  }, [eligible, query]);

  // Must sit above the `!open` bail-out: hooks after an early return change
  // order between renders, which React rejects outright.
  const zoneLabel = useMemo(() => localZoneAbbrev(), []);
  const theirTime = useMemo(
    () => clientLocalTime(date, time, selected?.timezone),
    [date, time, selected?.timezone],
  );

  if (!open) return null;

  const lockedToClient = Boolean(presetClientId) || Boolean(editing);
  const lockedName = selected
    ? clientDisplayName(selected)
    : (presetClientName || "").trim();
  const firstName = lockedName ? lockedName.split(/\s+/)[0] : "your client";

  const save = async () => {
    if (!clientId) {
      setError("Pick a client first.");
      return;
    }
    const start = new Date(`${date}T${time}`);
    if (Number.isNaN(start.getTime())) {
      setError("Pick a valid date and time.");
      return;
    }
    if (start.getTime() < Date.now()) {
      setError("Pick a time in the future.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        scheduled_start_at: start.toISOString(),
        duration_minutes: duration,
        title: title.trim() || null,
        note: note.trim() || null,
        requires_approval: needsApproval,
      };
      const saved = editing
        ? await updateScheduledCall(editing.id, payload)
        : await scheduleCall({ client_id: clientId, ...payload });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(friendlyScheduleError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-call-title"
        tabIndex={-1}
        // Column layout so the actions stay pinned: on a short laptop viewport
        // the form scrolls past the fold, and a submit button that scrolls away
        // reads as a dead end.
        className="flex max-h-[92vh] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{ ...cardStyle, color: DASHBOARD.text }}
      >
        <div className="flex-1 overflow-y-auto p-6">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h2
              id="schedule-call-title"
              className="m-0 text-[18px] font-bold tracking-tight"
            >
              {editing ? "Reschedule call" : "Schedule a call"}
            </h2>
            <p className="mt-1 text-[13.5px]" style={{ color: DASHBOARD.textSecondary }}>
              {lockedName
                ? `A 1-on-1 video call with ${lockedName}.`
                : "Pick a client and a time."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={btnIcon}
            style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {!lockedToClient ? (
          <div className="mb-4">
            <label className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
              Client
            </label>
            {selected ? (
              <button
                type="button"
                onClick={() => setClientId("")}
                className="flex w-full items-center gap-3 rounded-[10px] border px-3 py-2.5 text-left transition hover:bg-white/[0.04]"
                style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
              >
                <span
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[12px] font-bold"
                  style={{
                    background: DASHBOARD.accentMutedBg,
                    color: DASHBOARD.accentSoft,
                  }}
                >
                  {initialsFrom(clientDisplayName(selected))}
                </span>
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">
                  {clientDisplayName(selected)}
                </span>
                <span className="text-[12px]" style={{ color: DASHBOARD.textFaint }}>
                  Change
                </span>
              </button>
            ) : (
              <>
                <div className="relative mb-2">
                  <Search
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: DASHBOARD.textFaint }}
                  />
                  <input
                    autoFocus
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search clients"
                    className="w-full rounded-[9px] border py-2.5 pl-9 pr-3 text-[14px] outline-none"
                    style={inputStyle}
                  />
                </div>
                <div
                  className="max-h-[210px] overflow-y-auto rounded-[10px] border"
                  style={{ borderColor: DASHBOARD.border }}
                >
                  {filtered.length === 0 ? (
                    <p
                      className="m-0 px-3 py-6 text-center text-[13px]"
                      style={{ color: DASHBOARD.textFaint }}
                    >
                      {eligible.length === 0
                        ? "No clients have linked their FitFo app account yet."
                        : "No clients match that search."}
                    </p>
                  ) : (
                    filtered.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setClientId(c.id)}
                        className="flex w-full items-center gap-3 border-b px-3 py-2.5 text-left transition last:border-b-0 hover:bg-white/[0.04]"
                        style={{ borderColor: DASHBOARD.borderSubtle }}
                      >
                        <span
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[12px] font-bold"
                          style={{
                            background: DASHBOARD.grayBg,
                            color: DASHBOARD.textSecondary,
                          }}
                        >
                          {initialsFrom(clientDisplayName(c))}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[14px]">
                          {clientDisplayName(c)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        ) : null}

        <div className="mb-4 grid grid-cols-2 gap-3">
          <div>
            <label className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
              Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-[9px] border px-3 py-2.5 text-[14px] outline-none"
              style={inputStyle}
            />
          </div>
          <div>
            <label className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
              Time
            </label>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="w-full rounded-[9px] border px-3 py-2.5 text-[14px] outline-none"
              style={inputStyle}
            />
          </div>
        </div>

        {/* Whose 6pm? Always name the coach's zone, and add the client's only
            when it differs, so a cross-timezone booking cannot be misread. */}
        <p
          className="-mt-2 mb-4 text-[12.5px]"
          style={{ color: DASHBOARD.textFaint }}
        >
          Times are in your timezone{zoneLabel ? ` (${zoneLabel})` : ""}.
          {theirTime ? (
            <>
              {" "}
              For {firstName} that is{" "}
              <span style={{ color: DASHBOARD.textSecondary, fontWeight: 600 }}>
                {theirTime}
              </span>
              .
            </>
          ) : null}
        </p>

        <div className="mb-4">
          <label className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
            Length
          </label>
          <div className="flex gap-2">
            {DURATION_CHOICES.map((mins) => {
              const active = duration === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setDuration(mins)}
                  aria-pressed={active}
                  className="flex-1 rounded-[9px] border py-2 text-[13px] font-bold transition"
                  style={{
                    borderColor: active ? DASHBOARD.accent : DASHBOARD.border,
                    background: active ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
                    color: active ? DASHBOARD.accentSoft : DASHBOARD.textSecondary,
                  }}
                >
                  {mins} min
                </button>
              );
            })}
          </div>
        </div>

        <div className="mb-4">
          <label className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
            What is it about (optional)
          </label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Coaching call"
            maxLength={120}
            className="mb-2 w-full rounded-[9px] border px-3 py-2.5 text-[14px] outline-none"
            style={inputStyle}
          />
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Anything they should prep or bring"
            rows={2}
            maxLength={1000}
            className="w-full resize-y rounded-[9px] border px-3 py-2.5 text-[14px] outline-none"
            style={inputStyle}
          />
        </div>

        <label
          className="mb-5 flex cursor-pointer items-start gap-3 rounded-[10px] border px-3.5 py-3 transition hover:bg-white/[0.03]"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
        >
          <input
            type="checkbox"
            checked={needsApproval}
            onChange={(e) => setNeedsApproval(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#ff5a14]"
          />
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold">
              Ask {firstName} to confirm
            </span>
            <span
              className="mt-0.5 block text-[12.5px]"
              style={{ color: DASHBOARD.textSecondary }}
            >
              {needsApproval
                ? "They get a request and the call stays pending until they accept."
                : "The call is booked right away and they just get a heads up."}
            </span>
          </span>
        </label>

        </div>

        <div
          className="shrink-0 border-t px-6 py-4"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
        >
          {error ? (
            <p className="mb-3 text-[13px]" style={{ color: DASHBOARD.red }}>
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className={btnGhost}
              style={{ borderColor: DASHBOARD.border, color: DASHBOARD.textSecondary }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || !clientId}
              className={btnPrimary}
              style={{ background: DASHBOARD.accent }}
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : null}
              {editing ? "Save changes" : needsApproval ? "Send request" : "Book call"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
