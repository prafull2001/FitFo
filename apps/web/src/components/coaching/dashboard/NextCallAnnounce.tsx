"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Check, Loader2, Megaphone, X } from "lucide-react";

import {
  createCoachLiveSession,
  fetchCoachLiveSessions,
  reannounceCoachLiveSession,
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

/** Short zone label for a date in the browser's local timezone (e.g. EST, CST, EDT). */
function localTimezoneAbbr(date: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat(undefined, {
      timeZoneName: "short",
    })
      .formatToParts(date)
      .find((p) => p.type === "timeZoneName")?.value;
    return part?.trim() || "";
  } catch {
    return "";
  }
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
    timeZoneName: "short",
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

type AnnounceAudience = "community" | "app";

/**
 * Prominent announce card for the next call.
 * Audience: community clients only, or the whole FitFo app.
 */
export function NextCallAnnounce() {
  const [next, setNext] = useState<CoachLiveSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reannounced, setReannounced] = useState(false);
  const [reannounceNote, setReannounceNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("Community call");
  const [whenLocal, setWhenLocal] = useState(defaultStartLocal);
  const [audience, setAudience] = useState<AnnounceAudience>("community");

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
  const whenTzAbbr = useMemo(() => {
    const d = whenLocal ? new Date(whenLocal) : new Date();
    return localTimezoneAbbr(Number.isNaN(d.getTime()) ? new Date() : d);
  }, [whenLocal]);
  const isScheduledView = Boolean(next && !editing);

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
    const isPublic = audience === "app";
    setSaving(true);
    setError(null);
    try {
      if (next?.id && editing) {
        const updated = await updateCoachLiveSession(next.id, {
          title: cleanTitle,
          scheduled_start_at: start.toISOString(),
          status: "scheduled",
          is_public: isPublic,
        });
        setNext(updated);
      } else {
        const created = await createCoachLiveSession({
          title: cleanTitle,
          scheduled_start_at: start.toISOString(),
          is_public: isPublic,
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
    if (
      !window.confirm(
        "Cancel this upcoming call? It will no longer show for the selected audience.",
      )
    )
      return;
    setSaving(true);
    setError(null);
    try {
      await updateCoachLiveSession(next.id, { status: "cancelled" });
      setNext(null);
      setEditing(false);
      setWhenLocal(defaultStartLocal());
      setAudience("community");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel the call.");
    } finally {
      setSaving(false);
    }
  };

  const reannounce = async () => {
    if (!next?.id || saving) return;
    setSaving(true);
    setError(null);
    setReannounced(false);
    setReannounceNote(null);
    try {
      const result = await reannounceCoachLiveSession(next.id);
      const n = result.recipients ?? result.tokens ?? 0;
      const scope = result.is_public ? "FitFo users" : "community clients";
      setReannounceNote(`Sent to ${n} ${scope}`);
      setReannounced(true);
      window.setTimeout(() => {
        setReannounced(false);
        setReannounceNote(null);
      }, 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reannounce the call.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div
        className="mt-6 flex items-center gap-2 rounded-2xl border px-5 py-5 text-sm"
        style={{
          borderColor: "rgba(255,90,20,0.35)",
          background: DASHBOARD.accentMutedBg,
          color: DASHBOARD.textMuted,
        }}
      >
        <Loader2 size={16} className="animate-spin" style={{ color: DASHBOARD.accent }} />
        Loading next call…
      </div>
    );
  }

  return (
    <div
      className="relative mt-6 overflow-hidden rounded-2xl border p-5 sm:p-6"
      style={{
        borderColor: isScheduledView
          ? "rgba(52,211,153,0.35)"
          : "rgba(255,90,20,0.45)",
        background: isScheduledView
          ? "linear-gradient(145deg, rgba(52,211,153,0.10) 0%, #151517 42%, #151517 100%)"
          : "linear-gradient(145deg, rgba(255,90,20,0.18) 0%, #1a1210 38%, #151517 100%)",
        boxShadow: isScheduledView
          ? "0 0 0 1px rgba(52,211,153,0.08), 0 12px 40px rgba(0,0,0,0.35)"
          : "0 0 0 1px rgba(255,90,20,0.12), 0 12px 40px rgba(255,90,20,0.12)",
      }}
    >
      <div
        className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full blur-3xl"
        style={{
          background: isScheduledView
            ? "rgba(52,211,153,0.18)"
            : "rgba(255,90,20,0.28)",
        }}
      />

      <div className="relative flex items-start gap-3.5">
        <div
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
          style={{
            background: isScheduledView ? DASHBOARD.greenBg : DASHBOARD.accentMutedBg,
            color: isScheduledView ? DASHBOARD.green : DASHBOARD.accent,
          }}
        >
          {isScheduledView ? <CalendarClock size={22} /> : <Megaphone size={22} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p
              className="text-[11px] font-bold uppercase tracking-[0.14em]"
              style={{ color: isScheduledView ? DASHBOARD.green : DASHBOARD.accentSoft }}
            >
              {isScheduledView ? "Scheduled" : "Action needed"}
            </p>
            {!isScheduledView ? (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                style={{
                  background: DASHBOARD.accentTagBg,
                  color: DASHBOARD.accentSoft,
                }}
              >
                Clients waiting
              </span>
            ) : null}
          </div>
          <h3
            className="mt-1 text-[20px] font-bold leading-tight tracking-tight sm:text-[22px]"
            style={{ color: DASHBOARD.text }}
          >
            {isScheduledView ? "Next call" : "Announce your next call"}
          </h3>
          <p className="mt-1.5 text-[13.5px] leading-snug" style={{ color: DASHBOARD.textSecondary }}>
            {isScheduledView
              ? next?.is_public
                ? "Shown app-wide. Anyone on FitFo can see this time."
                : "Shown to your community on Coach Hub and Live sessions."
              : "Pick a time and who should see it."}
          </p>
        </div>
      </div>

      {error ? (
        <p className="relative mt-4 text-sm text-red-400">{error}</p>
      ) : null}

      {isScheduledView && next ? (
        <div className="relative mt-5">
          <div
            className="rounded-xl border px-4 py-4"
            style={{
              borderColor: "rgba(52,211,153,0.22)",
              background: "rgba(0,0,0,0.28)",
            }}
          >
            <p className="text-[17px] font-bold" style={{ color: DASHBOARD.text }}>
              {next.title?.trim() || "Community call"}
            </p>
            <p className="mt-1 text-[15px] font-bold" style={{ color: DASHBOARD.green }}>
              {whenLabel}
            </p>
            <p className="mt-1.5 text-[12px] font-semibold" style={{ color: DASHBOARD.textSecondary }}>
              {next.is_public ? "Whole app" : "Community only"}
            </p>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setTitle(next.title?.trim() || "Community call");
                setWhenLocal(
                  next.scheduled_start_at
                    ? toLocalInputValue(new Date(next.scheduled_start_at))
                    : defaultStartLocal(),
                );
                setAudience(next.is_public ? "app" : "community");
                setEditing(true);
              }}
              className="rounded-[10px] border px-3.5 py-2.5 text-[13px] font-bold"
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
              onClick={() => void reannounce()}
              className="inline-flex items-center gap-1.5 rounded-[10px] border px-3.5 py-2.5 text-[13px] font-bold disabled:opacity-50"
              style={{
                borderColor: "rgba(255,90,20,0.45)",
                background: "rgba(255,90,20,0.12)",
                color: DASHBOARD.accentSoft,
              }}
            >
              {saving ? (
                <Loader2 size={14} className="animate-spin" />
              ) : reannounced ? (
                <Check size={14} />
              ) : (
                <Megaphone size={14} />
              )}
              {reannounced ? reannounceNote || "Sent" : "Reannounce"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void cancel()}
              className="inline-flex items-center gap-1.5 rounded-[10px] border px-3.5 py-2.5 text-[13px] font-bold text-red-300 transition hover:border-red-400/40 disabled:opacity-50"
              style={{ borderColor: DASHBOARD.borderStrong }}
            >
              <X size={14} />
              Cancel call
            </button>
          </div>
        </div>
      ) : (
        <div className="relative mt-5 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                className="mb-1.5 block text-[12px] font-bold uppercase tracking-wide"
                style={{ color: DASHBOARD.textSecondary }}
              >
                Title
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
                placeholder="Community call"
                className="w-full rounded-xl border px-3.5 py-3 text-[15px] font-medium outline-none"
                style={{
                  borderColor: "rgba(255,90,20,0.28)",
                  background: "rgba(0,0,0,0.35)",
                  color: DASHBOARD.text,
                }}
              />
            </div>
            <div>
              <label
                className="mb-1.5 flex items-center justify-between gap-2 text-[12px] font-bold uppercase tracking-wide"
                style={{ color: DASHBOARD.textSecondary }}
              >
                <span>When</span>
                {whenTzAbbr ? (
                  <span
                    className="rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide"
                    style={{
                      background: DASHBOARD.accentTagBg,
                      color: DASHBOARD.accentSoft,
                    }}
                  >
                    {whenTzAbbr}
                  </span>
                ) : null}
              </label>
              <input
                type="datetime-local"
                value={whenLocal}
                onChange={(e) => setWhenLocal(e.target.value)}
                className="w-full rounded-xl border px-3.5 py-3 text-[15px] font-medium outline-none"
                style={{
                  borderColor: "rgba(255,90,20,0.28)",
                  background: "rgba(0,0,0,0.35)",
                  color: DASHBOARD.text,
                  colorScheme: "dark",
                }}
              />
              {whenTzAbbr ? (
                <p className="mt-1.5 text-[11.5px]" style={{ color: DASHBOARD.textMuted }}>
                  Time is in your local timezone ({whenTzAbbr}).
                </p>
              ) : null}
            </div>
          </div>

          <div>
            <p
              className="mb-1.5 text-[12px] font-bold uppercase tracking-wide"
              style={{ color: DASHBOARD.textSecondary }}
            >
              Announce to
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    id: "community" as const,
                    label: "Community",
                    hint: "Your clients only",
                  },
                  {
                    id: "app" as const,
                    label: "Whole app",
                    hint: "Everyone on FitFo",
                  },
                ] as const
              ).map((opt) => {
                const active = audience === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAudience(opt.id)}
                    className="rounded-xl border px-3.5 py-3 text-left transition"
                    style={{
                      borderColor: active
                        ? "rgba(255,90,20,0.55)"
                        : DASHBOARD.borderStrong,
                      background: active
                        ? "rgba(255,90,20,0.14)"
                        : "rgba(0,0,0,0.28)",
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
          </div>

          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
            <button
              type="button"
              disabled={saving}
              onClick={() => void announce()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-[15px] font-bold text-black transition hover:brightness-110 disabled:opacity-50 sm:flex-1"
              style={{ background: DASHBOARD.accent }}
            >
              {saving ? <Loader2 size={17} className="animate-spin" /> : <Check size={17} />}
              {next ? "Update call" : "Announce call"}
            </button>
            {editing ? (
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-xl border px-4 py-3.5 text-[13px] font-bold sm:w-auto"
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
