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
        label: "Due today",
        className: "border-primary/35 bg-primary/15 text-primary",
      };
    case "overdue":
      return {
        label: "Overdue",
        className: "border-red-500/30 bg-red-500/10 text-red-300",
      };
    default:
      return {
        label: "Upcoming",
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
  const [open, setOpen] = useState(task.status === "due_today" || task.status === "overdue");
  const [copied, setCopied] = useState(false);
  const badge = statusBadge(task.status);
  const done = task.status === "done";

  return (
    <div
      className={`rounded-xl border px-4 py-3.5 transition ${
        task.status === "due_today"
          ? "border-primary/35 bg-primary/5"
          : task.status === "overdue"
            ? "border-red-500/25 bg-red-500/5"
            : "border-border-soft bg-surface"
      }`}
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => onToggle(task)}
          aria-label={done ? `Mark ${task.title} incomplete` : `Mark ${task.title} done`}
          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition ${
            done
              ? "border-emerald-500/40 bg-emerald-500 text-black"
              : "border-border-soft bg-surface-muted text-transparent hover:border-primary/50"
          } ${busy ? "opacity-50" : ""}`}
        >
          <Check size={14} strokeWidth={3} />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p
              className={`text-sm font-semibold ${done ? "text-text-muted line-through" : "text-text-primary"}`}
            >
              {task.title}
            </p>
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
            >
              {badge.label}
            </span>
            <span className="text-[12px] text-text-muted">{formatTaskDate(task.date)}</span>
          </div>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">{task.summary}</p>

          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-text-muted transition hover:text-text-primary"
          >
            {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {open ? "Hide details" : "Caption & examples"}
          </button>

          {open ? (
            <div className="mt-3 space-y-3 border-t border-border-soft/70 pt-3">
              {task.examples ? (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    Examples
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
                    {task.examples}
                  </p>
                </div>
              ) : null}
              {task.caption ? (
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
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
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                    >
                      <Copy size={12} />
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap rounded-lg border border-border-soft bg-bg/60 px-3 py-2.5 text-[13px] leading-relaxed text-text-secondary">
                    {task.caption}
                  </p>
                </div>
              ) : null}
              {task.notes ? (
                <p className="text-[12px] italic leading-relaxed text-text-muted">{task.notes}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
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
    <section className="overflow-hidden rounded-2xl border border-primary/30 bg-linear-to-b from-primary/10 to-surface">
      <div className="border-b border-primary/20 px-5 py-4 sm:px-6">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <CalendarDays size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-text-primary">{calendar.title}</h2>
              <span className="text-[13px] font-medium text-text-secondary">
                {calendar.completed_count}/{calendar.total_count} done
              </span>
            </div>
            <p className="mt-0.5 text-[13px] text-text-secondary">{calendar.subtitle}</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
            {calendar.all_done ? (
              <p className="mt-2 text-[13px] font-medium text-emerald-300">
                All posts checked off — you&apos;re ready for launch day.
              </p>
            ) : calendar.next_due ? (
              <p className="mt-2 text-[13px] text-text-secondary">
                Next up:{" "}
                <span className="font-semibold text-text-primary">
                  {calendar.next_due.title}
                </span>
                {calendar.next_due.status === "overdue" ? " (overdue)" : null}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="space-y-2.5 px-5 py-4 sm:px-6">
        {calendar.tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            busy={busyId === task.id}
            onToggle={toggle}
          />
        ))}

        {calendar.tips.length > 0 ? (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setTipsOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-text-muted transition hover:text-text-primary"
            >
              {tipsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              In-between day ideas
            </button>
            {tipsOpen ? (
              <ul className="mt-2 space-y-1.5 rounded-xl border border-border-soft bg-bg/40 px-4 py-3">
                {calendar.tips.map((tip) => (
                  <li key={tip} className="text-[13px] leading-relaxed text-text-secondary">
                    · {tip}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {error ? <p className="text-[13px] text-red-300">{error}</p> : null}
      </div>
    </section>
  );
}
