"use client";

import { useCallback, useEffect, useState } from "react";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_CLASS,
} from "@/components/admin/AdminPageHeader";

const WEEKLY_API = "/api/admin/challenges/weekly";

interface WeeklyDefaults {
  title: string;
  description: string;
  cover_emoji: string;
  logic_mode: string;
  metric_type: string;
  target_value: number;
}

interface WeeklyChallenge {
  id: string;
  title: string;
  description: string;
  cover_emoji: string;
  logic_mode: string;
  metric_type: string;
  target_value: number | null;
  start_at: string | null;
  end_at: string | null;
  status: string;
  is_featured: boolean;
  participant_count: number;
  group_progress: number;
  creator?: {
    display_name?: string | null;
    handle?: string | null;
  } | null;
}

interface LeaderboardRow {
  rank: number;
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  current_value: number;
  hit_target: boolean;
  joined_at?: string | null;
}

interface WeeklyPayload {
  challenge: WeeklyChallenge | null;
  stats: {
    participant_count: number;
    hit_target_count: number;
    group_progress: number;
  };
  leaderboard: LeaderboardRow[];
  defaults: WeeklyDefaults;
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function AdminChallengesPage() {
  const [data, setData] = useState<WeeklyPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [title, setTitle] = useState("4 Workouts This Week");
  const [description, setDescription] = useState(
    "Show up four times before the week ends. Log any completed workout. That is the whole challenge.",
  );
  const [metricType, setMetricType] = useState("workout_count");
  const [logicMode, setLogicMode] = useState("competitive_race");
  const [targetValue, setTargetValue] = useState("4");

  const applyPayload = useCallback((json: WeeklyPayload) => {
    setData(json);
    const source = json.challenge ?? json.defaults;
    setTitle(source.title || json.defaults.title);
    setDescription(source.description || json.defaults.description);
    setMetricType(source.metric_type || json.defaults.metric_type);
    setLogicMode(source.logic_mode || json.defaults.logic_mode);
    setTargetValue(
      String(source.target_value ?? json.defaults.target_value ?? 4),
    );
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(WEEKLY_API, { cache: "no-store" });
      const json = (await res.json()) as WeeklyPayload & { detail?: string };
      if (!res.ok) {
        throw new Error(
          json.detail ||
            (res.status === 401
              ? "Admin login required."
              : `Failed to load (${res.status}).`),
        );
      }
      applyPayload(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load.");
    } finally {
      setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    void load();
  }, [load]);

  const dropChallenge = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`${WEEKLY_API}/drop`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          metric_type: metricType,
          logic_mode: logicMode,
          target_value: Number(targetValue) || 4,
          cover_emoji: "🔥",
          target_exercises: [],
        }),
      });
      const json = (await res.json()) as WeeklyPayload & { detail?: string };
      if (!res.ok) {
        throw new Error(json.detail || `Drop failed (${res.status}).`);
      }
      applyPayload(json);
      setNotice("Challenge of the week is live. 7-day timer starts today.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drop failed.");
    } finally {
      setBusy(false);
    }
  }, [
    applyPayload,
    description,
    logicMode,
    metricType,
    targetValue,
    title,
  ]);

  const endChallenge = useCallback(async () => {
    if (!window.confirm("End Challenge of the week now? It will leave the app shelf.")) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`${WEEKLY_API}/end`, { method: "POST" });
      const json = (await res.json()) as WeeklyPayload & { detail?: string };
      if (!res.ok) {
        throw new Error(json.detail || `End failed (${res.status}).`);
      }
      applyPayload(json);
      setNotice("Challenge ended.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "End failed.");
    } finally {
      setBusy(false);
    }
  }, [applyPayload]);

  const challenge = data?.challenge ?? null;
  const stats = data?.stats;

  return (
    <div className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Challenge of the week"
        description="Drop Jacob's weekly challenge, keep it on a 7-day clock, and track joins + progress from here. Mobile Community → Challenges reads the same row."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || busy}
            className="rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm font-semibold text-text-primary hover:bg-surface-muted disabled:opacity-50"
          >
            Refresh
          </button>
        }
      />

      {error ? (
        <div className="mt-6 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="mt-6 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-text-primary">
          {notice}
        </div>
      ) : null}

      {loading && !data ? (
        <p className="mt-10 text-sm text-text-muted">Loading…</p>
      ) : (
        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <section className="space-y-4 rounded-2xl border border-border-soft bg-surface p-5">
            <div>
              <h2 className="text-lg font-semibold text-text-primary">Drop this week</h2>
              <p className="mt-1 text-sm text-text-secondary">
                Publishes a fresh 7-day window (today → +7 days UTC) and resets progress
                baselines. Replaces the current featured challenge in place.
              </p>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                Title
              </span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border border-border-soft bg-background px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                Description
              </span>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
                className="w-full rounded-lg border border-border-soft bg-background px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Metric
                </span>
                <select
                  value={metricType}
                  onChange={(e) => setMetricType(e.target.value)}
                  className="w-full rounded-lg border border-border-soft bg-background px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
                >
                  <option value="workout_count">Workouts</option>
                  <option value="total_volume">Volume (lb)</option>
                  <option value="total_reps">Reps</option>
                  <option value="exercise_pr">Exercise PR</option>
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Mode
                </span>
                <select
                  value={logicMode}
                  onChange={(e) => setLogicMode(e.target.value)}
                  className="w-full rounded-lg border border-border-soft bg-background px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
                >
                  <option value="competitive_race">Race (personal)</option>
                  <option value="collaborative_coop">Together (group)</option>
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Target
                </span>
                <input
                  value={targetValue}
                  onChange={(e) => setTargetValue(e.target.value)}
                  inputMode="decimal"
                  className="w-full rounded-lg border border-border-soft bg-background px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void dropChallenge()}
                className="rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-white hover:opacity-90 disabled:opacity-50"
              >
                {busy ? "Working…" : "Drop weekly challenge"}
              </button>
              <button
                type="button"
                disabled={busy || !challenge || challenge.status === "completed"}
                onClick={() => void endChallenge()}
                className="rounded-lg border border-border-soft bg-surface-muted px-4 py-2.5 text-sm font-semibold text-text-primary hover:bg-background disabled:opacity-50"
              >
                End now
              </button>
            </div>
          </section>

          <section className="space-y-5">
            <div className="rounded-2xl border border-border-soft bg-surface p-5">
              <h2 className="text-lg font-semibold text-text-primary">Live on mobile</h2>
              {challenge ? (
                <div className="mt-4 space-y-3">
                  <div>
                    <p className="text-xl font-bold text-text-primary">{challenge.title}</p>
                    <p className="mt-1 text-sm text-text-secondary">
                      {challenge.description}
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                    <div className="rounded-xl bg-background px-3 py-2">
                      <dt className="text-xs text-text-muted">Status</dt>
                      <dd className="font-semibold capitalize text-text-primary">
                        {challenge.status}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-background px-3 py-2">
                      <dt className="text-xs text-text-muted">Joined</dt>
                      <dd className="font-semibold text-text-primary">
                        {stats?.participant_count ?? challenge.participant_count}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-background px-3 py-2">
                      <dt className="text-xs text-text-muted">Hit goal</dt>
                      <dd className="font-semibold text-text-primary">
                        {stats?.hit_target_count ?? 0}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-background px-3 py-2">
                      <dt className="text-xs text-text-muted">Host</dt>
                      <dd className="font-semibold text-text-primary">
                        {challenge.creator?.display_name ?? "Jacob"}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-xs text-text-muted">
                    {formatWhen(challenge.start_at)} → {formatWhen(challenge.end_at)}
                  </p>
                </div>
              ) : (
                <p className="mt-3 text-sm text-text-secondary">
                  No featured weekly challenge yet. Drop one to put it on mobile.
                </p>
              )}
            </div>

            <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
              <div className="border-b border-border-soft px-5 py-4">
                <h2 className="text-lg font-semibold text-text-primary">Leaderboard</h2>
                <p className="text-sm text-text-secondary">
                  Top 100 joiners. Same progress engine as the app.
                </p>
              </div>
              {(data?.leaderboard?.length ?? 0) === 0 ? (
                <p className="px-5 py-8 text-sm text-text-muted">No joiners yet.</p>
              ) : (
                <div className="max-h-[480px] overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-surface-muted text-xs uppercase tracking-wide text-text-muted">
                      <tr>
                        <th className="px-4 py-2 font-semibold">#</th>
                        <th className="px-4 py-2 font-semibold">Member</th>
                        <th className="px-4 py-2 font-semibold">Progress</th>
                        <th className="px-4 py-2 font-semibold">Goal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data?.leaderboard.map((row) => (
                        <tr
                          key={row.user_id}
                          className="border-t border-border-soft"
                        >
                          <td className="px-4 py-2.5 text-text-muted">{row.rank}</td>
                          <td className="px-4 py-2.5 text-text-primary">
                            {row.full_name || row.username || row.user_id.slice(0, 8)}
                          </td>
                          <td className="px-4 py-2.5 font-semibold text-text-primary">
                            {Math.round(row.current_value).toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5 text-text-secondary">
                            {row.hit_target ? "Done" : "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
