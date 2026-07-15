"use client";

import { useCallback, useEffect, useState } from "react";
import { Flame, Loader2, RefreshCw } from "lucide-react";

interface StreakOverview {
  user_id: string;
  timezone: string;
  local_today: string;
  current_streak_days: number;
  longest_streak_days: number;
  total_workouts: number;
  admin_adjustment_count: number;
  active_streak_days: string[];
  previous_current_streak_days?: number;
  adjusted_dates?: string[];
  removed_workout_ids?: string[];
  changed?: boolean;
}

async function streakApi<T>(
  path: string,
  userId: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`/api/admin/users/streak/${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    body: init?.body ?? JSON.stringify({ user_id: userId }),
  });
  const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  if (!res.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return body as T;
}

export function StreakAdjustPanel({
  userId,
  onUpdated,
}: {
  userId: string;
  onUpdated: () => void;
}) {
  const [overview, setOverview] = useState<StreakOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [targetDays, setTargetDays] = useState(0);
  const [reason, setReason] = useState("Login outage streak restore");

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await streakApi<StreakOverview>("overview", userId, {
        method: "POST",
      });
      setOverview(data);
      setTargetDays(data.current_streak_days);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load streak data.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const applyStreak = async () => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const data = await streakApi<StreakOverview>("adjust", userId, {
        method: "POST",
        body: JSON.stringify({
          user_id: userId,
          target_current_days: targetDays,
          reason: reason.trim() || undefined,
        }),
      });
      setOverview(data);
      setTargetDays(data.current_streak_days);
      if (data.changed) {
        const added = data.adjusted_dates?.length ?? 0;
        const removed = data.removed_workout_ids?.length ?? 0;
        const parts: string[] = [];
        if (added > 0) parts.push(`backfilled ${added} day${added === 1 ? "" : "s"}`);
        if (removed > 0) parts.push(`removed ${removed} admin adjustment${removed === 1 ? "" : "s"}`);
        setSuccess(
          `Streak updated to ${data.current_streak_days} days${
            parts.length ? ` (${parts.join(", ")})` : ""
          }.`,
        );
        onUpdated();
      } else {
        setSuccess("Streak already matches the target.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Streak update failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-lg border border-border bg-surface p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Workout streak
          </h3>
          <p className="mt-1 text-sm text-text-muted">
            Restore or correct streaks by backfilling missing workout days (uses profile timezone).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading || busy}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs text-text-muted hover:text-text-primary disabled:opacity-60"
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          Refresh
        </button>
      </div>

      {loading && !overview ? (
        <p className="mt-4 text-sm text-text-muted">Loading streak data…</p>
      ) : null}

      {overview ? (
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-500/15 px-2.5 py-0.5 font-medium text-orange-300">
            <Flame size={14} />
            Current: {overview.current_streak_days}d
          </span>
          <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 text-text-muted">
            Longest: {overview.longest_streak_days}d
          </span>
          <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 text-text-muted">
            TZ: {overview.timezone}
          </span>
          {overview.admin_adjustment_count > 0 ? (
            <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-amber-300">
              {overview.admin_adjustment_count} admin adjustment
              {overview.admin_adjustment_count === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs text-text-muted" htmlFor={`streak-target-${userId}`}>
            Set current streak to
          </label>
          <input
            id={`streak-target-${userId}`}
            type="number"
            min={0}
            max={730}
            value={targetDays}
            onChange={(e) => setTargetDays(Math.max(0, Number(e.target.value) || 0))}
            className="mt-1 block h-9 w-24 rounded-lg border border-border bg-background px-2 text-sm"
          />
        </div>
        <div className="min-w-[220px] flex-1">
          <label className="text-xs text-text-muted" htmlFor={`streak-reason-${userId}`}>
            Reason (stored on backfill rows)
          </label>
          <input
            id={`streak-reason-${userId}`}
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="mt-1 block h-9 w-full rounded-lg border border-border bg-background px-2 text-sm"
          />
        </div>
        <button
          type="button"
          onClick={() => void applyStreak()}
          disabled={busy || loading}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-60"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Flame size={14} />}
          Apply streak
        </button>
      </div>

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
      {success ? <p className="mt-3 text-sm text-emerald-400">{success}</p> : null}

      {overview?.active_streak_days?.length ? (
        <p className="mt-3 text-xs text-text-muted">
          Active streak days ({overview.local_today} local):{" "}
          {overview.active_streak_days.join(", ")}
        </p>
      ) : overview && !loading ? (
        <p className="mt-3 text-xs text-text-muted">No active streak right now.</p>
      ) : null}
    </section>
  );
}
