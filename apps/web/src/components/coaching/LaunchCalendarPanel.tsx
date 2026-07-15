"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy, CalendarDays } from "lucide-react";

import {
  completeLaunchCalendarTask,
  uncompleteLaunchCalendarTask,
  type LaunchCalendar,
  type LaunchCalendarTask,
} from "@/lib/coachingApi";

function formatTaskDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (!Number.isFinite(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(d);
}

function statusBadge(status: LaunchCalendarTask["status"]): {
  label: string;
  className: string;
} {
  switch (status) {
    case "done":
      return {
        label: "Done",
        className: "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
      };
    case "due_today":
      return {
        label: "Today",
        className: "border-primary/35 bg-primary/15 text-primary",
      };
    case "overdue":
      return {
        label: "Overdue",
        className: "border-red-500/30 bg-red-500/10 text-red-300",
      };
    default:
      return {
        label: "Soon",
        className: "border-border-soft bg-surface-muted text-text-muted",
      };
  }
}

function TaskRow({
  task,
  busy,
  onToggle,
}: {
  task: LaunchCalendarTask;
  busy: boolean;
  onToggle: (task: LaunchCalendarTask) => void;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const badge = statusBadge(task.status);
  const done = task.status === "done";
  const hasDetails = Boolean(task.examples || task.caption || task.notes);

  return (
    <div
      className={`border-b border-border-soft/60 last:border-0 ${
        task.status === "overdue"
          ? "bg-red-500/[0.04]"
          : task.status === "due_today"
            ? "bg-primary/[0.04]"
            : ""
      }`}
    >
      <div className="flex items-center gap-2.5 px-3 py-2 sm:px-3.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => onToggle(task)}
          aria-label={done ? `Mark ${task.title} incomplete` : `Mark ${task.title} done`}
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition ${
            done
              ? "border-emerald-500/40 bg-emerald-500 text-black"
              : "border-border-soft bg-surface-muted text-transparent hover:border-primary/50"
          } ${busy ? "opacity-50" : ""}`}
        >
          <Check size={12} strokeWidth={3} />
        </button>

        <button
          type="button"
          onClick={() => hasDetails && setOpen((v) => !v)}
          className={`min-w-0 flex-1 text-left ${hasDetails ? "cursor-pointer" : "cursor-default"}`}
        >
          <div className="flex items-center gap-2">
            <p
              className={`min-w-0 truncate text-[13px] font-medium ${
                done ? "text-text-muted line-through" : "text-text-primary"
              }`}
            >
              {task.title}
            </p>
            <span
              className={`shrink-0 rounded-full border px-1.5 py-px text-[10px] font-medium ${badge.className}`}
            >
              {badge.label}
            </span>
            <span className="ml-auto shrink-0 text-[11px] tabular-nums text-text-muted">
              {formatTaskDate(task.date)}
            </span>
            {hasDetails ? (
              open ? (
                <ChevronUp size={14} className="shrink-0 text-text-muted" />
              ) : (
                <ChevronDown size={14} className="shrink-0 text-text-muted" />
              )
            ) : null}
          </div>
          {!open && task.summary ? (
            <p className="mt-0.5 truncate text-[11px] text-text-muted">{task.summary}</p>
          ) : null}
        </button>
      </div>

      {open && hasDetails ? (
        <div className="space-y-2 border-t border-border-soft/50 px-3 pb-2.5 pt-2 sm:pl-10 sm:pr-3.5">
          {task.summary ? (
            <p className="text-[12px] leading-snug text-text-secondary">{task.summary}</p>
          ) : null}
          {task.examples ? (
            <p className="text-[12px] leading-snug text-text-secondary">
              <span className="font-semibold text-text-muted">Examples · </span>
              {task.examples}
            </p>
          ) : null}
          {task.caption ? (
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                  Caption
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(task.caption!);
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1500);
                    } catch {
                      /* ignore */
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-text-muted transition hover:text-text-primary"
                >
                  <Copy size={11} />
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="whitespace-pre-wrap rounded-md border border-border-soft bg-bg/50 px-2.5 py-2 text-[12px] leading-snug text-text-secondary">
                {task.caption}
              </p>
            </div>
          ) : null}
          {task.notes ? (
            <p className="text-[11px] italic leading-snug text-text-muted">{task.notes}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function LaunchCalendarPanel({
  calendar: initial,
  onChange,
}: {
  calendar: LaunchCalendar;
  onChange?: (next: LaunchCalendar) => void;
}) {
  const [calendar, setCalendar] = useState(initial);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tipsOpen, setTipsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCalendar(initial);
  }, [initial]);

  const pct =
    calendar.total_count > 0
      ? Math.round((calendar.completed_count / calendar.total_count) * 100)
      : 0;

  async function toggle(task: LaunchCalendarTask) {
    setBusyId(task.id);
    setError(null);
    try {
      const next =
        task.status === "done"
          ? await uncompleteLaunchCalendarTask(task.id)
          : await completeLaunchCalendarTask(task.id);
      setCalendar(next);
      onChange?.(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update task");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-border-soft bg-surface/60">
      <div className="flex items-center gap-2.5 border-b border-border-soft px-3 py-2.5 sm:px-3.5">
        <CalendarDays size={16} className="shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="truncate text-[13px] font-semibold text-text-primary">
              {calendar.title}
            </h2>
            <span className="shrink-0 text-[11px] tabular-nums text-text-muted">
              {calendar.completed_count}/{calendar.total_count}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
            {calendar.all_done ? (
              <span className="shrink-0 text-[11px] font-medium text-emerald-300">Ready</span>
            ) : calendar.next_due ? (
              <span className="max-w-[55%] truncate text-[11px] text-text-muted">
                Next:{" "}
                <span
                  className={
                    calendar.next_due.status === "overdue"
                      ? "font-medium text-red-300"
                      : "font-medium text-text-secondary"
                  }
                >
                  {calendar.next_due.title}
                  {calendar.next_due.status === "overdue" ? " · overdue" : ""}
                </span>
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div>
        {calendar.tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            busy={busyId === task.id}
            onToggle={toggle}
          />
        ))}
      </div>

      {calendar.tips.length > 0 ? (
        <div className="border-t border-border-soft px-3 py-2 sm:px-3.5">
          <button
            type="button"
            onClick={() => setTipsOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-text-muted transition hover:text-text-primary"
          >
            {tipsOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            In-between ideas
          </button>
          {tipsOpen ? (
            <ul className="mt-1.5 space-y-1 text-[12px] leading-snug text-text-secondary">
              {calendar.tips.map((tip) => (
                <li key={tip}>· {tip}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="border-t border-border-soft px-3 py-2 text-[12px] text-red-300 sm:px-3.5">
          {error}
        </p>
      ) : null}
    </section>
  );
}
