"use client";

import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";

import {
  upsertClientDailyCheckin,
  type CohortClient,
} from "@/lib/coachingApi";

import {
  AVATAR_BG,
  clientDisplayName,
  clientInitials,
} from "./clientCells";
import { dash, DASHBOARD } from "./dashboardTheme";

type FilterKey = "all" | "missing" | "logged";

type DailyLog = NonNullable<CohortClient["daily_log_today"]>;

const STRENGTH_OPTIONS = [
  { id: "yes", label: "Yes" },
  { id: "modified", label: "Modified" },
  { id: "skipped", label: "Skipped" },
  { id: "rest_day", label: "Rest day" },
] as const;

function prettify(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatSteps(steps: number): string {
  if (steps >= 1000) {
    const k = steps / 1000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return `${Math.round(steps)}`;
}

export function formatDailyLogSummary(log: DailyLog | null | undefined): string {
  if (!log) return "—";
  const bits: string[] = [];
  if (typeof log.weight === "number" && Number.isFinite(log.weight)) {
    bits.push(`${Math.round(log.weight)} lb`);
  }
  if (typeof log.daily_steps === "number" && Number.isFinite(log.daily_steps)) {
    bits.push(`${formatSteps(log.daily_steps)} steps`);
  }
  if (typeof log.cardio_minutes === "number" && log.cardio_minutes > 0) {
    const modality = log.cardio_modality ? ` ${prettify(String(log.cardio_modality))}` : "";
    bits.push(`Cardio ${Math.round(log.cardio_minutes)}m${modality}`);
  }
  if (log.workout_completed) {
    bits.push(`Strength: ${prettify(String(log.workout_completed))}`);
  }
  if (log.nutrition_on_plan) {
    bits.push(`Nutrition: ${prettify(String(log.nutrition_on_plan))}`);
  }
  return bits.length > 0 ? bits.join(" · ") : "Logged";
}

function hasLoggedToday(client: CohortClient): boolean {
  return Boolean(client.daily_log_today) || Boolean(client.checked_in_today);
}

type Metric = { label: string; value: string };

function dailyLogMetrics(log: DailyLog | null | undefined): Metric[] {
  return [
    {
      label: "Weight",
      value:
        typeof log?.weight === "number" && Number.isFinite(log.weight)
          ? `${Math.round(log.weight)} lb`
          : "—",
    },
    {
      label: "Steps",
      value:
        typeof log?.daily_steps === "number" && Number.isFinite(log.daily_steps)
          ? formatSteps(log.daily_steps)
          : "—",
    },
    {
      label: "Cardio",
      value:
        typeof log?.cardio_minutes === "number" && log.cardio_minutes > 0
          ? `${Math.round(log.cardio_minutes)}m${
              log.cardio_modality ? ` ${prettify(String(log.cardio_modality))}` : ""
            }`
          : "—",
    },
    {
      label: "Strength",
      value: log?.workout_completed ? prettify(String(log.workout_completed)) : "—",
    },
  ];
}

function MetricGrid({ metrics }: { metrics: Metric[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {metrics.map((m) => (
        <div
          key={m.label}
          className="rounded-[10px] border px-3 py-2.5"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
        >
          <p
            className="text-[10px] font-bold uppercase tracking-[0.08em]"
            style={{ color: DASHBOARD.textFaint }}
          >
            {m.label}
          </p>
          <p
            className="mt-1 truncate text-[15px] font-semibold"
            style={{ color: m.value === "—" ? DASHBOARD.textFaint : DASHBOARD.text }}
            title={m.value}
          >
            {m.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function DailyCheckInModal({
  client,
  onClose,
  onOpenProfile,
  onSaved,
}: {
  client: CohortClient;
  onClose: () => void;
  onOpenProfile: () => void;
  onSaved: (log: DailyLog) => void;
}) {
  const logged = hasLoggedToday(client);
  const [editing, setEditing] = useState(!logged);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const log = client.daily_log_today;

  const [weight, setWeight] = useState(
    typeof log?.weight === "number" ? String(log.weight) : "",
  );
  const [steps, setSteps] = useState(
    typeof log?.daily_steps === "number" ? String(log.daily_steps) : "",
  );
  const [strength, setStrength] = useState(log?.workout_completed ?? "");
  const [cardioMinutes, setCardioMinutes] = useState(
    typeof log?.cardio_minutes === "number" && log.cardio_minutes > 0
      ? String(log.cardio_minutes)
      : "",
  );
  const [cardioModality, setCardioModality] = useState(log?.cardio_modality ?? "");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const weightN = weight.trim() ? Number(weight) : undefined;
      const stepsN = steps.trim() ? Number(steps) : undefined;
      const cardioN = cardioMinutes.trim() ? Number(cardioMinutes) : undefined;
      if (weight.trim() && (!Number.isFinite(weightN!) || weightN! <= 0)) {
        throw new Error("Enter a valid weight.");
      }
      if (steps.trim() && (!Number.isFinite(stepsN!) || stepsN! < 0)) {
        throw new Error("Enter valid steps.");
      }
      if (
        cardioMinutes.trim() &&
        (!Number.isFinite(cardioN!) || cardioN! < 0)
      ) {
        throw new Error("Enter valid cardio minutes.");
      }
      const res = await upsertClientDailyCheckin(client.id, {
        weight: weightN,
        daily_steps: stepsN,
        workout_completed: strength || undefined,
        cardio_minutes: cardioN ?? 0,
        cardio_modality: cardioN && cardioN > 0 ? cardioModality || "other" : undefined,
      });
      const saved = res.checkin;
      const next: DailyLog = {
        date: typeof saved.date === "string" ? saved.date : log?.date ?? null,
        weight: typeof saved.weight === "number" ? saved.weight : weightN ?? null,
        daily_steps:
          typeof saved.daily_steps === "number" ? saved.daily_steps : stepsN ?? null,
        workout_completed:
          typeof saved.workout_completed === "string"
            ? saved.workout_completed
            : strength || null,
        nutrition_on_plan: log?.nutrition_on_plan ?? null,
        cardio_minutes: cardioN && cardioN > 0 ? cardioN : null,
        cardio_modality:
          cardioN && cardioN > 0 ? cardioModality || "other" : null,
        submitted_at:
          typeof saved.submitted_at === "string"
            ? saved.submitted_at
            : new Date().toISOString(),
      };
      onSaved(next);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save check-in.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-4 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="flex max-h-[min(640px,90vh)] w-full max-w-md flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/40"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-checkin-modal-title"
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: DASHBOARD.border }}
        >
          <div className="min-w-0">
            <h3
              id="daily-checkin-modal-title"
              className="truncate text-[15px] font-semibold"
              style={{ color: DASHBOARD.text }}
            >
              {clientDisplayName(client)}
            </h3>
            <p className="mt-0.5 text-[12px]" style={{ color: DASHBOARD.textMuted }}>
              Today’s daily check-in · one per day
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 transition hover:bg-white/[0.06]"
            style={{ color: DASHBOARD.textMuted }}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {!editing ? (
            <>
              <div className="mb-3 flex items-center justify-between">
                <span
                  className="inline-flex h-6 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-bold"
                  style={{
                    background: logged ? DASHBOARD.greenBg : DASHBOARD.yellowBg,
                    color: logged ? DASHBOARD.green : DASHBOARD.yellow,
                  }}
                >
                  {logged ? "Logged" : "Missing"}
                </span>
                <button
                  type="button"
                  className={dash.btnGhost}
                  onClick={() => setEditing(true)}
                >
                  Edit
                </button>
              </div>
              <MetricGrid metrics={dailyLogMetrics(log)} />
              {log?.nutrition_on_plan ? (
                <p className="mt-3 text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
                  Nutrition: {prettify(String(log.nutrition_on_plan))}
                </p>
              ) : null}
            </>
          ) : (
            <div className="space-y-3">
              <label className="block">
                <span
                  className="mb-1 block text-[11px] font-bold uppercase tracking-[0.08em]"
                  style={{ color: DASHBOARD.textFaint }}
                >
                  Weight (lb)
                </span>
                <input
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  inputMode="decimal"
                  placeholder="e.g. 175"
                  className={dash.input + " w-full"}
                />
              </label>
              <label className="block">
                <span
                  className="mb-1 block text-[11px] font-bold uppercase tracking-[0.08em]"
                  style={{ color: DASHBOARD.textFaint }}
                >
                  Steps
                </span>
                <input
                  value={steps}
                  onChange={(e) => setSteps(e.target.value)}
                  inputMode="numeric"
                  placeholder="e.g. 8500"
                  className={dash.input + " w-full"}
                />
              </label>
              <div>
                <span
                  className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.08em]"
                  style={{ color: DASHBOARD.textFaint }}
                >
                  Strength
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {STRENGTH_OPTIONS.map((opt) => {
                    const active = strength === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setStrength(opt.id)}
                        className="rounded-full border px-3 py-1.5 text-[12.5px] font-semibold"
                        style={{
                          borderColor: active ? DASHBOARD.accent : DASHBOARD.borderStrong,
                          background: active ? DASHBOARD.accentMutedBg : DASHBOARD.elevated,
                          color: active ? DASHBOARD.accentSoft : DASHBOARD.textSecondary,
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="block">
                <span
                  className="mb-1 block text-[11px] font-bold uppercase tracking-[0.08em]"
                  style={{ color: DASHBOARD.textFaint }}
                >
                  Cardio minutes
                </span>
                <input
                  value={cardioMinutes}
                  onChange={(e) => setCardioMinutes(e.target.value)}
                  inputMode="numeric"
                  placeholder="0 if none"
                  className={dash.input + " w-full"}
                />
              </label>
              {cardioMinutes.trim() && Number(cardioMinutes) > 0 ? (
                <label className="block">
                  <span
                    className="mb-1 block text-[11px] font-bold uppercase tracking-[0.08em]"
                    style={{ color: DASHBOARD.textFaint }}
                  >
                    Cardio type
                  </span>
                  <input
                    value={cardioModality}
                    onChange={(e) => setCardioModality(e.target.value)}
                    placeholder="e.g. treadmill"
                    className={dash.input + " w-full"}
                  />
                </label>
              ) : null}
              {error ? (
                <p
                  aria-live="polite"
                  className="text-[13px]"
                  style={{ color: DASHBOARD.red }}
                >
                  {error}
                </p>
              ) : null}
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-between gap-2 border-t px-5 py-3"
          style={{ borderColor: DASHBOARD.border }}
        >
          <button type="button" className={dash.btnGhost} onClick={onOpenProfile}>
            Profile
          </button>
          {editing ? (
            <div className="flex items-center gap-2">
              {logged ? (
                <button
                  type="button"
                  className={dash.btnGhost}
                  disabled={saving}
                  onClick={() => {
                    setEditing(false);
                    setError(null);
                  }}
                >
                  Cancel
                </button>
              ) : null}
              <button
                type="button"
                className={dash.btnAccent}
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          ) : (
            <button type="button" className={dash.btnAccent} onClick={onClose}>
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export interface CheckInsPanelProps {
  clients: CohortClient[];
  totalClients: number;
  hasMoreClients?: boolean;
  loadingMoreClients?: boolean;
  onLoadMoreClients?: () => void;
  onOpenProfile: (client: CohortClient) => void;
  onClientDailyLogUpdated?: (clientId: string, log: DailyLog) => void;
  search?: string;
  onSearchChange?: (value: string) => void;
}

export function clientCanCheckIn(client: CohortClient): boolean {
  // No linked FitFo profile → not a real app client yet (waitlist / code-sent).
  // Community product members have a separate surface — don't count them as
  // missing private daily check-ins. Paused clients aren't expected to log.
  if (!String(client.profile_id || "").trim()) return false;
  if ((client.status || "").toLowerCase() === "paused") return false;
  if ((client.client_type || "one_on_one") === "community") return false;
  return true;
}

export function CheckInsPanel({
  clients,
  totalClients,
  hasMoreClients = false,
  loadingMoreClients = false,
  onLoadMoreClients,
  onOpenProfile,
  onClientDailyLogUpdated,
  search = "",
  onSearchChange,
}: CheckInsPanelProps) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [selected, setSelected] = useState<CohortClient | null>(null);

  const roster = useMemo(
    () => clients.filter(clientCanCheckIn),
    [clients],
  );

  const rows = useMemo(() => {
    const list = roster.filter((client) => {
      const logged = hasLoggedToday(client);
      if (filter === "missing") return !logged;
      if (filter === "logged") return logged;
      return true;
    });
    return list.sort((a, b) => {
      const aLogged = hasLoggedToday(a) ? 1 : 0;
      const bLogged = hasLoggedToday(b) ? 1 : 0;
      if (aLogged !== bLogged) return aLogged - bLogged;
      return clientDisplayName(a).localeCompare(clientDisplayName(b));
    });
  }, [roster, filter]);

  const counts = useMemo(() => {
    let logged = 0;
    for (const client of roster) {
      if (hasLoggedToday(client)) logged += 1;
    }
    return {
      all: roster.length,
      logged,
      missing: roster.length - logged,
    };
  }, [roster]);

  const filters: { key: FilterKey; label: string }[] = [
    { key: "all", label: "All" },
    { key: "missing", label: "Missing today" },
    { key: "logged", label: "Logged today" },
  ];

  const selectedLive =
    selected == null
      ? null
      : roster.find((c) => c.id === selected.id) ??
        (clientCanCheckIn(selected) ? selected : null);

  return (
    <div className="mx-auto w-full max-w-[1360px] pb-16">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex h-[38px] min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#151517] px-3 transition focus-within:border-[#ff5a14]/70 focus-within:ring-2 focus-within:ring-[#ff5a14]/20 sm:max-w-[320px]">
          <Search size={15} className="shrink-0 text-[#9a9aa4]" />
          <input
            aria-label="Search clients"
            value={search}
            onChange={(e) => onSearchChange?.(e.target.value)}
            placeholder="Search clients"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#f5f5f4] outline-none placeholder:text-[#8a8a94]"
          />
        </div>
        <p className="text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
          {counts.logged} logged · {counts.missing} missing today
        </p>
      </div>

      {hasMoreClients ? (
        <p className="mb-3 text-[12px]" style={{ color: DASHBOARD.textFaint }}>
          Showing loaded clients ({roster.length} of {totalClients})
        </p>
      ) : null}

      <div
        className="mb-4 flex flex-wrap items-center gap-2 border-b pb-3"
        style={{ borderColor: DASHBOARD.border }}
      >
        {filters.map((t) => {
          const active = t.key === filter;
          return (
            <button
              key={t.key}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(t.key)}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
              style={{
                borderColor: active ? DASHBOARD.accent : DASHBOARD.border,
                background: active ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
                color: active ? DASHBOARD.text : DASHBOARD.textMuted,
                fontWeight: active ? 700 : 500,
              }}
            >
              <span>{t.label}</span>
              <span
                className="text-[11.5px] font-bold"
                style={{ color: active ? DASHBOARD.accentSoft : DASHBOARD.textFaint }}
              >
                {counts[t.key]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((client) => {
          const logged = hasLoggedToday(client);
          const dailyLogSummary = formatDailyLogSummary(client.daily_log_today);
          const summary = logged
            ? dailyLogSummary === "—"
              ? "Logged today"
              : dailyLogSummary
            : "No check-in today";
          return (
            <article
              key={client.id}
              className="rounded-xl border p-4 text-left"
              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardDeep }}
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                    style={{ background: AVATAR_BG }}
                  >
                    {clientInitials(client)}
                  </span>
                  <div className="min-w-0">
                    <p
                      className="truncate text-[13.5px] font-semibold"
                      style={{ color: DASHBOARD.text }}
                    >
                      {clientDisplayName(client)}
                    </p>
                  </div>
                </div>
                <span
                  className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-bold"
                  style={{
                    background: logged ? DASHBOARD.greenBg : DASHBOARD.yellowBg,
                    color: logged ? DASHBOARD.green : DASHBOARD.yellow,
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: logged ? DASHBOARD.green : DASHBOARD.yellow }}
                  />
                  {logged ? "Logged" : "Missing"}
                </span>
              </div>
              <p
                className="line-clamp-2 min-h-10 text-[13px] leading-5"
                style={{
                  color: logged ? DASHBOARD.textSecondary : DASHBOARD.textMuted,
                }}
                title={summary}
              >
                {summary}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className={dash.btnGhost}
                  onClick={() => onOpenProfile(client)}
                >
                  Profile
                </button>
                <button
                  type="button"
                  className={dash.btnAccent}
                  onClick={() => setSelected(client)}
                >
                  {logged ? "View check-in" : "Log check-in"}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <div
          className="rounded-xl border px-5 py-12 text-center text-sm"
          style={{ borderColor: DASHBOARD.border, color: DASHBOARD.textMuted }}
        >
          No clients in this group.
        </div>
      ) : null}

      <div className="mt-3.5 flex items-center justify-between px-0.5">
        <p className="text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
          {hasMoreClients
            ? `Showing ${roster.length} of ${totalClients}`
            : `${rows.length} of ${roster.length} shown · missing first`}
        </p>
        {hasMoreClients ? (
          <button
            type="button"
            onClick={onLoadMoreClients}
            disabled={loadingMoreClients}
            className="rounded-[9px] border px-3.5 py-2 text-[12.5px] font-bold disabled:opacity-60"
            style={{
              borderColor: DASHBOARD.borderStrong,
              background: DASHBOARD.elevated,
              color: DASHBOARD.text,
            }}
          >
            {loadingMoreClients ? "Loading…" : "Load more"}
          </button>
        ) : null}
      </div>

      {selectedLive ? (
        <DailyCheckInModal
          client={selectedLive}
          onClose={() => setSelected(null)}
          onOpenProfile={() => {
            const c = selectedLive;
            setSelected(null);
            onOpenProfile(c);
          }}
          onSaved={(log) => {
            onClientDailyLogUpdated?.(selectedLive.id, log);
            setSelected((prev) =>
              prev && prev.id === selectedLive.id
                ? { ...prev, daily_log_today: log, checked_in_today: true }
                : prev,
            );
          }}
        />
      ) : null}
    </div>
  );
}
