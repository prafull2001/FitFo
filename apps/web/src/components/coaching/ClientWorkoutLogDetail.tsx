"use client";

import { useMemo } from "react";
import { ChevronDown, Dumbbell, X } from "lucide-react";

import {
  groupWorkoutSetsByExercise,
  type ClientWorkoutDetail,
  type ClientWorkoutSetRow,
} from "@/lib/coachClientWorkouts";

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function setPerformance(set: ClientWorkoutSetRow): string {
  if (set.skipped) return "Skipped";
  const hasWeight = set.weight !== "—";
  const hasReps = set.reps !== "—";
  if (hasWeight && hasReps) return `${set.reps} × ${set.weight}`;
  if (hasReps) return set.reps;
  if (hasWeight) return set.weight;
  return "Logged";
}

function StatChip({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-border-soft bg-surface px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-0.5 text-sm font-semibold tabular-nums text-text-primary">{value}</p>
    </div>
  );
}

function SetCard({ set }: { set: ClientWorkoutSetRow }) {
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 ${
        set.skipped
          ? "border-border-soft/60 bg-surface-muted/40 opacity-70"
          : "border-border-soft bg-surface-muted"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Set {set.setLabel}
        </span>
        {set.edited ? (
          <span
            className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-primary"
            title={set.editedDetail}
          >
            Edited
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 text-[15px] font-semibold tabular-nums text-text-primary">
        {setPerformance(set)}
      </p>
      {set.rpe !== "—" ? (
        <p className="mt-0.5 text-xs text-text-muted">{set.rpe}</p>
      ) : null}
      {set.notes ? <p className="mt-1 text-xs italic text-text-muted">{set.notes}</p> : null}
    </div>
  );
}

export function ClientWorkoutLogDetail({
  detail,
  onClose,
}: {
  detail: ClientWorkoutDetail;
  onClose?: () => void;
}) {
  const groups = useMemo(() => groupWorkoutSetsByExercise(detail.sets), [detail.sets]);
  const totalVolume = useMemo(
    () => groups.reduce((sum, group) => sum + (group.volumeLbs ?? 0), 0),
    [groups],
  );

  const scheduleLabel =
    detail.week != null && detail.day != null
      ? `Week ${detail.week} · Day ${detail.day}`
      : detail.week != null
        ? `Week ${detail.week}`
        : detail.day != null
          ? `Day ${detail.day}`
          : null;

  return (
    <div className="overflow-hidden rounded-2xl border border-primary/20 bg-surface shadow-lg shadow-black/10">
      <div className="border-b border-border-soft bg-gradient-to-br from-primary/10 via-surface to-surface px-4 py-4 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Dumbbell size={16} className="shrink-0 text-primary" aria-hidden />
              <h3 className="text-lg font-semibold text-text-primary">{detail.title}</h3>
              <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
                {detail.source === "coaching" ? "Program" : "App"}
              </span>
            </div>
            <p className="mt-1.5 text-sm text-text-secondary">
              {fmtDate(detail.completedAt)}
              {fmtTime(detail.completedAt) ? ` · ${fmtTime(detail.completedAt)}` : ""}
            </p>
            {scheduleLabel ? (
              <p className="mt-0.5 text-xs font-medium text-primary/90">{scheduleLabel}</p>
            ) : null}
          </div>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border-soft bg-surface px-2.5 py-1.5 text-xs font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary"
            >
              <X size={14} />
              Close
            </button>
          ) : null}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatChip label="Exercises" value={groups.length} />
          <StatChip label="Sets" value={detail.sets.length} />
          {detail.durationMin ? <StatChip label="Duration" value={`${detail.durationMin} min`} /> : null}
          {totalVolume > 0 ? (
            <StatChip label="Volume" value={`${totalVolume.toLocaleString()} lb`} />
          ) : null}
          {detail.rating != null ? <StatChip label="Rating" value={`${detail.rating}/5`} /> : null}
          {detail.difficulty ? <StatChip label="Difficulty" value={detail.difficulty} /> : null}
        </div>
      </div>

      {detail.notes ? (
        <div className="border-b border-border-soft px-4 py-3 sm:px-5">
          <p className="text-sm leading-relaxed text-text-secondary">{detail.notes}</p>
        </div>
      ) : null}

      <div className="max-h-[min(60vh,520px)] overflow-y-auto">
        {groups.length ? (
          <div className="divide-y divide-border-soft">
            {groups.map((group) => (
              <section key={group.name} className="px-4 py-4 sm:px-5">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="text-[15px] font-semibold text-text-primary">{group.name}</h4>
                    <p className="mt-0.5 text-xs text-text-muted">
                      {group.sets.length} set{group.sets.length === 1 ? "" : "s"}
                      {group.volumeLbs ? ` · ${group.volumeLbs.toLocaleString()} lb volume` : ""}
                    </p>
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {group.sets.map((set, index) => (
                    <SetCard key={`${group.name}-${set.setLabel}-${index}`} set={set} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <p className="px-4 py-10 text-center text-sm text-text-muted sm:px-5">
            No set-by-set logs recorded for this workout.
          </p>
        )}
      </div>
    </div>
  );
}

export function WorkoutListRow({
  title,
  subtitle,
  source,
  selected,
  onClick,
}: {
  title: string;
  subtitle: string;
  source: "coaching" | "app";
  selected?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition sm:px-4 sm:py-3 ${
        selected
          ? "border-primary/40 bg-primary/5 ring-1 ring-primary/20"
          : "border-border-soft bg-surface-muted hover:border-primary/25 hover:bg-surface"
      }`}
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-text-primary">{title}</p>
        <p className="text-xs text-text-muted">{subtitle}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
          {source === "coaching" ? "Program" : "App"}
        </span>
        <ChevronDown
          size={16}
          className={`text-text-muted transition ${selected ? "rotate-180 text-primary" : ""}`}
        />
      </div>
    </button>
  );
}
