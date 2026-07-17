"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Check, Loader2, X } from "lucide-react";

import {
  createCoachLiveSession,
  fetchCoachLiveSessions,
  updateCoachLiveSession,
  type CoachLiveSession,
} from "@/lib/coachingApi";
import { DASHBOARD } from "./dashboardTheme";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Local `datetime-local` value from a Date. */
function toLocalInputValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Default: tomorrow at 6:00 PM local. */
function defaultStartLocal(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  return toLocalInputValue(d);
}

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

function pickNextScheduled(sessions: CoachLiveSession[]): CoachLiveSession | null {
  const now = Date.now();
  const upcoming = sessions
    .filter((s) => (s.status || "").toLowerCase() === "scheduled")
    .map((s) => {
      const at = s.scheduled_start_at ? new Date(s.scheduled_start_at).getTime() : NaN;
      return { s, at };
    })
    .filter((x) => Number.isFinite(x.at) && x.at >= now)
    .sort((a, b) => a.at - b.at);
  return upcoming[0]?.s ?? null;
}

/**
 * Clean announce card for the next community call.
 * Clients see this in Coach Hub / Live sessions once scheduled.
 */
export function NextCallAnnounce() {
  const [next, setNext] = useState<CoachLiveSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("Community call");
  const [whenLocal, setWhenLocal] = useState(defaultStartLocal);

  const load = useCallback(async () => {
    try {
      const payload = await fetchCoachLiveSessions();
      setNext(pickNextScheduled(payload.sessions ?? []));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load upcoming calls.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const whenLabel = useMemo(() => formatWhen(next?.scheduled_start_at), [next?.scheduled_start_at]);

  const announce = async () => {
    const start = new Date(whenLocal);
    if (Number.isNaN(start.getTime())) {
      setError("Pick a valid date and time.");
      return;
    }
    if (start.getTime() < Date.now() - 60_000) {
      setError("Pick a time in the future.");
      return;
    }
    const cleanTitle = title.trim() || "Community call";
    setSaving(true);
    setError(null);
    try {
      if (next?.id && editing) {
        const updated = await updateCoachLiveSession(next.id, {
          title: cleanTitle,
          scheduled_start_at: start.toISOString(),
          status: "scheduled",
        });
        setNext(updated);
      } else {
        const created = await createCoachLiveSession({
          title: cleanTitle,
          scheduled_start_at: start.toISOString(),
        });
        setNext(created);
      }
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not announce the call.");
    } finally {
      setSaving(false);
    }
  };

  const cancel = async () => {
    if (!next?.id) return;
    if (!window.confirm("Cancel this upcoming call? Clients will no longer see it.")) return;
    setSaving(true);
    setError(null);
    try {
      await updateCoachLiveSession(next.id, { status: "cancelled" });
      setNext(null);
      setEditing(false);
      setWhenLocal(defaultStartLocal());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel the call.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div
        className="mt-6 flex items-center gap-2 rounded-2xl border px-4 py-4 text-sm"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card, color: DASHBOARD.textMuted }}
      >
        <Loader2 size={16} className="animate-spin" />
        Loading next call…
      </div>
    );
  }

  return (
    <div
      className="mt-6 rounded-2xl border p-5"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p
            className="text-[11px] font-bold uppercase tracking-wide"
            style={{ color: DASHBOARD.textFaint }}
          >
            Next call
          </p>
          <p className="mt-1 text-sm" style={{ color: DASHBOARD.textSecondary }}>
            Announce a time so clients know when to show up.
          </p>
        </div>
        <CalendarClock size={18} style={{ color: DASHBOARD.accent }} />
      </div>

      {error ? (
        <p className="mt-3 text-sm text-red-400">{error}</p>
      ) : null}

      {next && !editing ? (
        <div className="mt-4">
          <p className="text-[17px] font-bold" style={{ color: DASHBOARD.text }}>
            {next.title?.trim() || "Community call"}
          </p>
          <p className="mt-1 text-sm font-semibold" style={{ color: DASHBOARD.accent }}>
            {whenLabel}
          </p>
          <p className="mt-2 text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
            Clients see this on Coach Hub and Live sessions.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setTitle(next.title?.trim() || "Community call");
                setWhenLocal(
                  next.scheduled_start_at
                    ? toLocalInputValue(new Date(next.scheduled_start_at))
                    : defaultStartLocal(),
                );
                setEditing(true);
              }}
              className="rounded-[9px] border px-3.5 py-2 text-[13px] font-bold"
              style={{
                borderColor: DASHBOARD.borderStrong,
                background: DASHBOARD.elevated,
                color: DASHBOARD.text,
              }}
            >
              Change
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void cancel()}
              className="inline-flex items-center gap-1.5 rounded-[9px] border px-3.5 py-2 text-[13px] font-bold text-red-300 transition hover:border-red-400/40 disabled:opacity-50"
              style={{ borderColor: DASHBOARD.borderStrong }}
            >
              <X size={14} />
              Cancel call
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <div>
            <label
              className="mb-1 block text-[12px] font-medium"
              style={{ color: DASHBOARD.textMuted }}
            >
              Title
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              placeholder="Community call"
              className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
              style={{
                borderColor: DASHBOARD.borderStrong,
                background: DASHBOARD.elevated,
                color: DASHBOARD.text,
              }}
            />
          </div>
          <div>
            <label
              className="mb-1 block text-[12px] font-medium"
              style={{ color: DASHBOARD.textMuted }}
            >
              When
            </label>
            <input
              type="datetime-local"
              value={whenLocal}
              onChange={(e) => setWhenLocal(e.target.value)}
              className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
              style={{
                borderColor: DASHBOARD.borderStrong,
                background: DASHBOARD.elevated,
                color: DASHBOARD.text,
                colorScheme: "dark",
              }}
            />
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={() => void announce()}
              className="inline-flex items-center gap-2 rounded-[9px] px-4 py-2.5 text-[13px] font-bold text-black transition disabled:opacity-50"
              style={{ background: DASHBOARD.accent }}
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
              {next ? "Update call" : "Announce call"}
            </button>
            {editing ? (
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-[9px] border px-3.5 py-2.5 text-[13px] font-bold"
                style={{
                  borderColor: DASHBOARD.borderStrong,
                  color: DASHBOARD.textSecondary,
                }}
              >
                Back
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
