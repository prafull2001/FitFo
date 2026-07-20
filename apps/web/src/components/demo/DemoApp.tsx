"use client";

import {
  Activity,
  Check,
  ChevronRight,
  Dumbbell,
  Footprints,
  Leaf,
  MessageCircle,
  Users,
  Video,
  User,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  DEMO_FIXTURE,
  formatSetsReps,
  formatTargetLabel,
  type DemoDashboard,
  type DemoExercise,
  type DemoTargetItem,
} from "@/lib/demoDashboard";

type TabKey = "training" | "meals" | "chat" | "room" | "live" | "profile";

const TABS: { key: TabKey; label: string; Icon: typeof Dumbbell }[] = [
  { key: "training", label: "Training", Icon: Dumbbell },
  { key: "meals", label: "Meals", Icon: Leaf },
  { key: "chat", label: "Chat", Icon: MessageCircle },
  { key: "room", label: "Room", Icon: Users },
  { key: "live", label: "Live", Icon: Video },
  { key: "profile", label: "Profile", Icon: User },
];

/** Copy for the tabs that are intentionally inert in the demo. */
const SHELL_COPY: Record<Exclude<TabKey, "training">, { title: string; body: string }> = {
  meals: {
    title: "Meals",
    body: "Macro targets, photo and voice food logging, and a searchable food database — live in the app.",
  },
  chat: {
    title: "Chat",
    body: "Direct thread with your coach, with program changes and check-in feedback in line.",
  },
  room: {
    title: "Room",
    body: "The group room where your coach posts to every client at once.",
  },
  live: {
    title: "Live",
    body: "Scheduled group calls and 1:1 video sessions with your coach.",
  },
  profile: {
    title: "Profile",
    body: "Your program history, progress photos, measurements, and billing.",
  },
};

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function todayLabel(): string {
  return new Date().toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

/** Pulls "RPE 8" / "rest 2:30" out of a coach's free-text note for the meta row. */
function splitNote(note: string | null | undefined): { rpe: string | null; rest: string | null } {
  const text = (note ?? "").trim();
  if (!text) return { rpe: null, rest: null };
  const rpe = text.match(/RPE\s*([\d.]+)/i);
  const rest = text.match(/rest\s*([\d]+:[\d]{2}|[\d]+\s*(?:s|sec|min|m)\b)/i);
  return { rpe: rpe ? `RPE ${rpe[1]}` : null, rest: rest ? rest[1] : null };
}

export function DemoApp() {
  const [tab, setTab] = useState<TabKey>("training");
  const [data, setData] = useState<DemoDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/demo/dashboard", { cache: "no-store" })
      .then((r) => r.json())
      .then((payload: DemoDashboard) => {
        if (!cancelled) setData(payload);
      })
      .catch(() => {
        if (!cancelled) setData(DEMO_FIXTURE);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const dashboard = data ?? DEMO_FIXTURE;

  return (
    <div className="flex w-full flex-col items-center gap-6">
      <PhoneFrame>
        <TopBar dashboard={dashboard} />
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tab === "training" ? (
            <TrainingScreen dashboard={dashboard} loading={loading} />
          ) : (
            <TabShell {...SHELL_COPY[tab]} onBack={() => setTab("training")} />
          )}
        </div>
        <BottomNav active={tab} onChange={setTab} />
      </PhoneFrame>

      <p className="max-w-md text-center text-xs leading-relaxed text-text-muted">
        Live demo of the FitFo client app. Training data is read from the real backend;
        anything you log here stays in your browser and is never saved.
      </p>
    </div>
  );
}

function PhoneFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative w-full max-w-[390px] rounded-[2.75rem] border border-border bg-surface p-2 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9)]">
      <div className="flex h-[780px] max-h-[80vh] flex-col overflow-hidden rounded-[2.25rem] bg-bg">
        {children}
      </div>
    </div>
  );
}

function TopBar({ dashboard }: { dashboard: DemoDashboard }) {
  const coachName = dashboard.header?.coach?.display_name ?? "FitFo";
  const initials = coachName
    .split(/[\s&]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <div className="flex items-center justify-between border-b border-border-soft px-4 py-3">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary-soft text-primary">
          <Zap className="h-4 w-4" fill="currentColor" />
        </span>
        <span className="text-sm font-bold tracking-tight text-text-primary">{initials || "FF"}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-raised text-[10px] font-bold text-text-secondary">
          CT
        </span>
        <span className="text-xs text-text-muted">Client</span>
      </div>
    </div>
  );
}

function TrainingScreen({ dashboard, loading }: { dashboard: DemoDashboard; loading: boolean }) {
  const [running, setRunning] = useState(false);
  const header = dashboard.header;
  const today = dashboard.today_workout;
  const workout = today?.workout ?? null;

  const subtitle = useMemo(() => {
    const parts: string[] = [];
    if (header?.current_week) {
      parts.push(
        header.total_weeks
          ? `Week ${header.current_week} of ${header.total_weeks}`
          : `Week ${header.current_week}`,
      );
    }
    if (header?.phase) parts.push(header.phase);
    return parts.join(" · ");
  }, [header]);

  if (running && workout) {
    return <WorkoutRunner workout={workout} onExit={() => setRunning(false)} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="pt-1">
        <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
          {todayLabel()}
        </div>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-text-primary">{greeting()}</h1>
        {subtitle ? <p className="mt-0.5 text-[13px] text-text-secondary">{subtitle}</p> : null}
      </header>

      {loading ? <SkeletonCard /> : null}

      {dashboard.next_action ? (
        <button
          type="button"
          className="flex w-full items-center gap-3 rounded-2xl border border-border-soft bg-surface px-3.5 py-3 text-left transition-colors hover:border-primary/40"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
            <Activity className="h-4.5 w-4.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold text-text-primary">
              {dashboard.next_action.label}
            </span>
            {dashboard.next_action.subtitle ? (
              <span className="block truncate text-[11px] text-text-muted">
                {dashboard.next_action.subtitle}
              </span>
            ) : null}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-text-muted" />
        </button>
      ) : null}

      {workout ? (
        <section className="rounded-2xl border border-border bg-surface p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="truncate text-base font-bold text-text-primary">{workout.name}</h3>
              <p className="mt-0.5 text-[11px] text-text-muted">
                {["Today", today?.week_number ? `Week ${today.week_number}` : null, header?.program_name]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-surface-raised px-2.5 py-1 text-[10px] font-semibold text-text-secondary">
              {workout.exercises.length} exercise{workout.exercises.length === 1 ? "" : "s"}
            </span>
          </div>

          {workout.note ? (
            <p className="mt-3 rounded-xl bg-surface-muted px-3 py-2 text-[11px] leading-relaxed text-text-secondary">
              {workout.note}
            </p>
          ) : null}

          <ul className="mt-3 flex flex-col gap-1.5">
            {workout.exercises.map((exercise, i) => (
              <ExerciseRow key={`${exercise.name}-${i}`} exercise={exercise} index={i + 1} />
            ))}
          </ul>

          <button
            type="button"
            onClick={() => setRunning(true)}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-bold text-white transition-colors hover:bg-primary-bright"
          >
            <Zap className="h-4 w-4" fill="currentColor" />
            Start workout
          </button>
        </section>
      ) : !loading ? (
        <RestCard reason={today?.reason ?? today?.state ?? null} />
      ) : null}

      {dashboard.daily_targets?.available && dashboard.daily_targets.items.length ? (
        <section className="rounded-2xl border border-border bg-surface p-4">
          <h3 className="text-sm font-bold text-text-primary">Today&apos;s targets</h3>
          <div className="mt-3 flex flex-col gap-2.5">
            {dashboard.daily_targets.items.map((item) => (
              <TargetRow key={item.key} item={item} />
            ))}
          </div>
        </section>
      ) : null}

      <WeekStrip dashboard={dashboard} />
    </div>
  );
}

function ExerciseRow({ exercise, index }: { exercise: DemoExercise; index: number }) {
  const setsReps = formatSetsReps(exercise);
  const { rpe, rest } = splitNote(exercise.notes);
  const meta = [setsReps, rpe].filter(Boolean).join(" · ");

  return (
    <li className="flex items-center gap-3 rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-surface-raised text-[11px] font-bold text-text-secondary">
        {index}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-text-primary">{exercise.name}</span>
        {meta ? <span className="block truncate text-[11px] text-text-muted">{meta}</span> : null}
      </span>
      {rest ? (
        <span className="shrink-0 text-right text-[9px] uppercase tracking-wide text-text-muted">
          rest
          <span className="block text-[11px] font-bold text-text-secondary">{rest}</span>
        </span>
      ) : null}
    </li>
  );
}

function TargetRow({ item }: { item: DemoTargetItem }) {
  const pct = Math.round((item.progress ?? 0) * 100);
  return (
    <div>
      <div className="flex items-baseline justify-between text-[11px]">
        <span className="font-semibold text-text-secondary">{formatTargetLabel(item)}</span>
        <span className="text-text-muted">
          <span className={item.on_track ? "text-primary" : "text-text-secondary"}>
            {item.current.toLocaleString()}
          </span>
          {" / "}
          {item.target.toLocaleString()} {item.unit}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-raised">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function WeekStrip({ dashboard }: { dashboard: DemoDashboard }) {
  const weekly = dashboard.weekly_progress?.workouts;
  if (!weekly?.available || weekly.planned <= 0) return null;

  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-text-primary">This week</h3>
        <span className="rounded-full bg-surface-raised px-2.5 py-1 text-[10px] font-semibold text-text-secondary">
          {weekly.completed} / {weekly.planned} done
        </span>
      </div>
      <div className="mt-3 flex gap-1.5">
        {Array.from({ length: weekly.planned }, (_, i) => {
          const done = i < weekly.completed;
          return (
            <div key={i} className="flex-1 text-center">
              <div
                className={`flex h-11 items-center justify-center rounded-xl border text-sm font-bold ${
                  done
                    ? "border-primary/40 bg-primary-soft text-primary"
                    : "border-border-soft bg-surface-raised text-text-muted"
                }`}
              >
                {done ? <Check className="h-4 w-4" /> : i + 1}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Local-only workout session. Nothing here is persisted — see /demo route docs. */
function WorkoutRunner({ workout, onExit }: { workout: NonNullable<DemoDashboard["today_workout"]>["workout"]; onExit: () => void }) {
  const exercises = workout?.exercises ?? [];
  const [done, setDone] = useState<Set<number>>(() => new Set());

  const toggle = useCallback((i: number) => {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  }, []);

  const complete = done.size === exercises.length && exercises.length > 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between pt-1">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold tracking-tight text-text-primary">{workout?.name}</h1>
          <p className="text-[11px] text-text-muted">
            {done.size} of {exercises.length} complete
          </p>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="shrink-0 rounded-lg border border-border-soft px-3 py-1.5 text-[11px] font-semibold text-text-secondary transition-colors hover:text-text-primary"
        >
          Exit
        </button>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-surface-raised">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-300"
          style={{ width: exercises.length ? `${(done.size / exercises.length) * 100}%` : "0%" }}
        />
      </div>

      <ul className="flex flex-col gap-2">
        {exercises.map((exercise, i) => {
          const checked = done.has(i);
          const setsReps = formatSetsReps(exercise);
          return (
            <li key={`${exercise.name}-${i}`}>
              <button
                type="button"
                onClick={() => toggle(i)}
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition-colors ${
                  checked
                    ? "border-primary/40 bg-primary-soft"
                    : "border-border-soft bg-surface-muted hover:border-border"
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    checked ? "border-primary bg-primary text-white" : "border-border text-transparent"
                  }`}
                >
                  <Check className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={`block truncate text-[13px] font-semibold ${
                      checked ? "text-text-primary line-through decoration-primary/50" : "text-text-primary"
                    }`}
                  >
                    {exercise.name}
                  </span>
                  {setsReps ? (
                    <span className="block truncate text-[11px] text-text-muted">{setsReps}</span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div
        className={`rounded-xl px-3 py-2.5 text-center text-[11px] ${
          complete ? "bg-primary-soft text-primary-soft-text" : "bg-surface-muted text-text-muted"
        }`}
      >
        {complete
          ? "Session complete — in the app this posts straight to your coach."
          : "Demo mode: progress stays in your browser and is not saved."}
      </div>
    </div>
  );
}

function RestCard({ reason }: { reason: string | null }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-6 text-center">
      <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-raised text-text-muted">
        <Footprints className="h-5 w-5" />
      </span>
      <h3 className="mt-3 text-sm font-bold text-text-primary">No session scheduled today</h3>
      <p className="mt-1 text-[11px] text-text-muted">
        {reason === "no_program"
          ? "Your coach is still building your program."
          : "Recovery is part of the plan — back at it tomorrow."}
      </p>
    </section>
  );
}

function TabShell({ title, body, onBack }: { title: string; body: string; onBack: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <h2 className="text-lg font-bold text-text-primary">{title}</h2>
      <p className="text-[13px] leading-relaxed text-text-secondary">{body}</p>
      <button
        type="button"
        onClick={onBack}
        className="mt-2 rounded-xl border border-border-soft px-4 py-2 text-[12px] font-semibold text-text-secondary transition-colors hover:border-primary/40 hover:text-text-primary"
      >
        Back to Training
      </button>
    </div>
  );
}

function BottomNav({ active, onChange }: { active: TabKey; onChange: (tab: TabKey) => void }) {
  return (
    <nav className="flex items-stretch justify-between border-t border-border-soft bg-surface px-1 pb-2 pt-1.5">
      {TABS.map(({ key, label, Icon }) => {
        const on = key === active;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onChange(key)}
            aria-current={on ? "page" : undefined}
            className={`flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 transition-colors ${
              on ? "text-primary" : "text-text-muted hover:text-text-secondary"
            }`}
          >
            <Icon className="h-[18px] w-[18px]" />
            <span className="text-[9px] font-medium">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-2xl border border-border bg-surface p-4">
      <div className="h-4 w-2/5 rounded bg-surface-raised" />
      <div className="mt-2 h-3 w-3/5 rounded bg-surface-muted" />
      <div className="mt-4 flex flex-col gap-1.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-12 rounded-xl bg-surface-muted" />
        ))}
      </div>
    </div>
  );
}
