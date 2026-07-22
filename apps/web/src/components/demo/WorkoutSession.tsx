"use client";

import { Check, ChevronLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { nextPrescription, type PlannedDay } from "@/lib/demoProgram";

import { COLORS } from "./demoTheme";
import { ProgressRing } from "./demoShared";
import type { ActiveWorkout, WorkoutSummary } from "./demoSession";

/**
 * Web port of the mobile in-workout tracker (ActiveWorkoutScreen +
 * WorkoutSetCard + WorkoutRestOverlay): one set at a time, weight/reps/RIR
 * per set, LAST-session values, rest countdown between sets, cursor-driven
 * advance, and a finish summary with volume plus a short debrief.
 */

type SetRow = {
  loggedWeight: string;
  loggedReps: string;
  rir: string;
  completed: boolean;
  skipped: boolean;
  target: number;
};

type SessionExercise = {
  name: string;
  weight: number;
  repLo: number;
  repHi: number;
  restSeconds: number;
  last: { weight: number; reps: number } | null;
  sets: SetRow[];
};

const COMPOUND = /squat|deadlift|bench|press|row|chin|pulldown|lunge|thrust/i;

function restFor(name: string): number {
  return COMPOUND.test(name) ? 180 : 90;
}

function buildSession(day: PlannedDay, loadMultiplier: number): SessionExercise[] {
  return day.exercises.map((exercise) => {
    // Current rep target: continue from last session inside the range.
    const target = Math.max(
      exercise.repLo,
      Math.min(exercise.repHi, exercise.last?.reps ?? exercise.repLo),
    );
    return {
      name: exercise.name,
      weight: Math.round((exercise.weight * loadMultiplier) / 2.5) * 2.5,
      repLo: exercise.repLo,
      repHi: exercise.repHi,
      restSeconds: restFor(exercise.name),
      last: exercise.last ?? null,
      sets: Array.from({ length: exercise.sets }, () => ({
        loggedWeight: "",
        loggedReps: "",
        rir: "",
        completed: false,
        skipped: false,
        target,
      })),
    };
  });
}

/** First set that is neither completed nor skipped (workoutUtils.findCursor). */
function findCursor(exercises: SessionExercise[]) {
  for (let ei = 0; ei < exercises.length; ei++) {
    for (let si = 0; si < exercises[ei].sets.length; si++) {
      const s = exercises[ei].sets[si];
      if (!s.completed && !s.skipped) return { ei, si };
    }
  }
  return null;
}

function computeVolume(exercises: SessionExercise[]): number {
  return exercises.reduce(
    (sum, ex) =>
      sum +
      ex.sets.reduce(
        (s, set) =>
          set.completed && set.loggedWeight && set.loggedReps
            ? s + parseFloat(set.loggedWeight) * parseInt(set.loggedReps, 10)
            : s,
        0,
      ),
    0,
  );
}

const RIR_CHOICES = ["0", "1", "2", "3", "4+"];

/* ─── Post-session debrief ───────────────────────────────────────────────── */

/** Named bands beat 1-10: numbers get anchored and inflated. */
const EFFORT_BANDS = [
  { key: "cruised", label: "Cruised it", srpe: 5.5 },
  { key: "solid", label: "Solid work", srpe: 7.5 },
  { key: "sent", label: "Sent it", srpe: 9 },
  { key: "cooked", label: "Cooked", srpe: 10 },
] as const;

const LOAD_FEEL = [
  { key: "lighter", label: "Lighter than usual" },
  { key: "right", label: "About right" },
  { key: "heavier", label: "Heavier than usual" },
] as const;

const PAIN_SEVERITY = [
  { key: "twinge", label: "Twinge" },
  { key: "worked", label: "Kept going but felt it" },
  { key: "stopped", label: "Had to stop" },
] as const;

const CUT_REASONS = [
  { key: "time", label: "Ran out of time" },
  { key: "equipment", label: "Gym was packed" },
  { key: "felt_off", label: "Felt off" },
  { key: "no_drive", label: "Just didn't have it" },
] as const;

type Debrief = {
  effort: string | null;
  loadFeel: string | null;
  painExercise: string | null;
  painSeverity: string | null;
  cutReason: string | null;
};

/**
 * The attribution line: what you told us -> what changed -> when you see it.
 * Never invents a change; when nothing moves it says so. Pain outranks
 * everything, then the objective log, then self-reported effort.
 */
function attribution(debrief: Debrief, ctx: { allRepsHit: boolean; nextDay: string }): string {
  if (debrief.painExercise) {
    if (debrief.painSeverity === "stopped") {
      return `${debrief.painExercise} goes straight to your coaches. They pull it and write in the same pattern from a different angle, and nothing loads that joint until it is cleared.`;
    }
    return `Flagging ${debrief.painExercise}. One more flag on it and your coaches swap it out, same volume, different angle.`;
  }
  if (debrief.cutReason === "time") {
    return `Short session logged as a time issue, so it won't count against you. Keep happening and your coaches trim this day down.`;
  }
  if (debrief.cutReason === "equipment") {
    return `Gym was packed, so this one won't read as a stall. Third time and your coaches sub in the machine version for good.`;
  }
  if (debrief.loadFeel === "heavier" && ctx.allRepsHit) {
    return `Same weights felt heavier but you still hit the reps. That's fatigue, not strength. Loads hold next session.`;
  }
  if (debrief.loadFeel === "heavier") {
    return `Weights felt heavy and reps came up short. Repeating this load next session before we push again.`;
  }
  if (debrief.loadFeel === "lighter" && ctx.allRepsHit) {
    return `Felt light and you hit everything. ${ctx.nextDay} your main lift takes a double jump instead of the usual single.`;
  }
  if (debrief.effort === "cooked" || debrief.effort === "sent") {
    return `Hard session logged. Two more like it with no rep gains and your coaches will pull the week back early.`;
  }
  return `Logged. Everything's tracking. Next session is the same plan, one rung heavier.`;
}

export function WorkoutSession({
  day,
  initial = null,
  onProgress,
  onFinish,
  onExit,
  loadMultiplier = 1,
}: {
  day: PlannedDay;
  /** A persisted mid-session state to resume, when it belongs to this day. */
  initial?: ActiveWorkout | null;
  /** Called with the live session state on every change, for persistence. */
  onProgress?: (state: ActiveWorkout) => void;
  onFinish: (summary: WorkoutSummary) => void;
  onExit: () => void;
  /** 0.6 during a programmed deload week. */
  loadMultiplier?: number;
}) {
  const [exercises, setExercises] = useState<SessionExercise[]>(() => {
    // Resume the saved session only when it is this day's session; anything
    // else (or nothing saved) starts clean.
    if (initial && initial.dayName === day.name && initial.exercises.length > 0) {
      return initial.exercises.map((ex) => ({ ...ex, sets: ex.sets.map((s) => ({ ...s })) }));
    }
    return buildSession(day, loadMultiplier);
  });
  const [rest, setRest] = useState<{ total: number; left: number; note: string | null } | null>(null);
  const [debrief, setDebrief] = useState<Debrief>({
    effort: null,
    loadFeel: null,
    painExercise: null,
    painSeverity: null,
    cutReason: null,
  });
  const [sent, setSent] = useState(false);
  const [painOpen, setPainOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  // Set on mount, never during render (purity), resumed from a saved session.
  const startRef = useRef<number | null>(null);
  const resumedStartRef = useRef<number | null>(
    initial && initial.dayName === day.name ? initial.startedAt : null,
  );

  useEffect(() => {
    if (startRef.current === null) {
      const resumed = resumedStartRef.current;
      startRef.current =
        resumed !== null && resumed > 0 && resumed <= Date.now() ? resumed : Date.now();
    }
    const tick = () => {
      if (startRef.current !== null) {
        setElapsed(Math.max(0, Math.floor((Date.now() - startRef.current) / 1000)));
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  // Persist the whole session on every change: a reload mid-workout must cost
  // nothing. Runs after the mount effect above, so the start time is real.
  useEffect(() => {
    if (!onProgress) return;
    onProgress({
      dayName: day.name,
      startedAt: startRef.current ?? resumedStartRef.current ?? Date.now(),
      exercises,
    });
  }, [exercises, day.name, onProgress]);

  // Rest countdown tick. The overlay closes itself when the clock runs out,
  // inside the tick callback rather than synchronously in the effect body.
  useEffect(() => {
    if (!rest) return;
    const id = setTimeout(
      () => setRest((r) => (r && r.left > 1 ? { ...r, left: r.left - 1 } : null)),
      1000,
    );
    return () => clearTimeout(id);
  }, [rest]);

  const cursor = useMemo(() => findCursor(exercises), [exercises]);
  const totalSets = exercises.reduce((n, ex) => n + ex.sets.length, 0);
  const doneSets = exercises.reduce(
    (n, ex) => n + ex.sets.filter((s) => s.completed).length,
    0,
  );

  // The finish screen is a derived fact, not synced state: every set handled
  // and no rest running means the session is over. Rewinding a set from the
  // finish screen restores the cursor, which closes it again on its own.
  const finishOpen = !cursor && !rest;

  const updateSet = (patch: Partial<SetRow>) => {
    if (!cursor) return;
    setExercises((prev) =>
      prev.map((ex, ei) =>
        ei === cursor.ei
          ? {
              ...ex,
              sets: ex.sets.map((s, si) => (si === cursor.si ? { ...s, ...patch } : s)),
            }
          : ex,
      ),
    );
  };

  /**
   * A set only counts with real numbers in it. An explicit 0 weight is valid
   * (bodyweight movements), an empty field never is, and 0 reps never is.
   */
  const setIsLoggable = (set: SetRow): boolean => {
    const weight = parseFloat(set.loggedWeight.trim());
    const reps = parseInt(set.loggedReps.trim(), 10);
    return (
      set.loggedWeight.trim() !== "" &&
      Number.isFinite(weight) &&
      weight >= 0 &&
      Number.isFinite(reps) &&
      reps >= 1
    );
  };

  const commitSet = (skipped: boolean) => {
    if (!cursor) return;
    const exercise = exercises[cursor.ei];
    const set = exercise.sets[cursor.si];
    if (!skipped && !setIsLoggable(set)) return;
    const finalWeight = String(parseFloat(set.loggedWeight.trim()));
    const finalReps = String(parseInt(set.loggedReps.trim(), 10));

    const nextExercises = exercises.map((ex, ei) =>
      ei === cursor.ei
        ? {
            ...ex,
            sets: ex.sets.map((s, si) =>
              si === cursor.si
                ? skipped
                  ? { ...s, skipped: true }
                  : { ...s, completed: true, loggedWeight: finalWeight, loggedReps: finalReps }
                : s,
            ),
          }
        : ex,
    );
    setExercises(nextExercises);

    if (skipped) return;

    // Progression preview once the exercise's last set is logged.
    const updated = nextExercises[cursor.ei];
    const isLastSetOfExercise = cursor.si === updated.sets.length - 1;
    let note: string | null = null;
    if (isLastSetOfExercise) {
      // Every working set counts, not just the first two.
      const reps = updated.sets
        .filter((row) => row.completed)
        .map((row) => parseInt(row.loggedReps || "0", 10));
      const worst = reps.length ? Math.min(...reps) : 0;
      const best = reps.length ? Math.max(...reps) : 0;
      note = nextPrescription(
        {
          name: updated.name,
          sets: updated.sets.length,
          repLo: updated.repLo,
          repHi: updated.repHi,
          weight: updated.weight,
          last: updated.last,
        },
        worst,
        best,
        set.target,
      ).note;
    }

    // Rest only when another set remains (mobile drops rest at the end).
    if (findCursor(nextExercises)) {
      setRest({ total: exercise.restSeconds, left: exercise.restSeconds, note });
    }
  };

  const goBack = () => {
    let exitIfEmpty = false;
    // Rewind: un-log the most recent completed/skipped set before the cursor.
    setExercises((prev) => {
      const flat: { ei: number; si: number }[] = [];
      prev.forEach((ex, ei) => ex.sets.forEach((_, si) => flat.push({ ei, si })));
      const cur = findCursor(prev);
      const curFlat = cur
        ? flat.findIndex((f) => f.ei === cur.ei && f.si === cur.si)
        : flat.length;
      for (let i = curFlat - 1; i >= 0; i--) {
        const { ei, si } = flat[i];
        const s = prev[ei].sets[si];
        if (s.completed || s.skipped) {
          return prev.map((ex, e) =>
            e === ei
              ? {
                  ...ex,
                  sets: ex.sets.map((x, j) =>
                    j === si ? { ...x, completed: false, skipped: false } : x,
                  ),
                }
              : ex,
          );
        }
      }
      exitIfEmpty = true;
      return prev;
    });
    if (exitIfEmpty && exercises.every((ex) => ex.sets.every((s2) => !s2.completed && !s2.skipped))) {
      onExit();
    }
  };

  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  /** What this workout leaves behind: exactly the sets that were entered. */
  const buildSummary = (): WorkoutSummary => {
    const perExercise = exercises
      .map((ex) => {
        const done = ex.sets.filter((s) => s.completed);
        let topWeight = 0;
        let topReps = 0;
        for (const s of done) {
          const w = parseFloat(s.loggedWeight) || 0;
          const r = parseInt(s.loggedReps, 10) || 0;
          if (w > topWeight || (w === topWeight && r > topReps)) {
            topWeight = w;
            topReps = r;
          }
        }
        return { name: ex.name, setsLogged: done.length, topWeight, topReps };
      })
      .filter((entry) => entry.setsLogged > 0);
    return {
      name: day.name,
      setsLogged: doneSets,
      totalVolume: Math.round(computeVolume(exercises)),
      durationSec: elapsed,
      exercises: perExercise,
    };
  };

  const finish = () => onFinish(buildSummary());

  /* Finish: the post-session debrief, then the attribution message */
  if (finishOpen) {
    const volume = Math.round(computeVolume(exercises));
    // The integrity question only earns its place when the session came up
    // short, otherwise it's noise on a clean day.
    const cutShort = doneSets < totalSets * 0.8;
    const allRepsHit = exercises.every((ex) =>
      ex.sets.every((s) => !s.completed || parseInt(s.loggedReps || "0", 10) >= s.target),
    );
    return (
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[1.4px]" style={{ color: COLORS.primary }}>
            Session complete
          </p>
          <h1 className="text-[24px] font-black tracking-[-0.5px]" style={{ color: COLORS.textPrimary }}>
            {day.name}
          </h1>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {[
            { label: "Sets done", value: `${doneSets}` },
            { label: "Time", value: clock },
            { label: "Volume", value: `${volume.toLocaleString()} lb` },
          ].map((stat) => (
            <div
              key={stat.label}
              className="flex flex-col items-center gap-1 rounded-2xl px-2 py-3.5"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <span className="text-[17px] font-black" style={{ color: COLORS.textPrimary }}>
                {stat.value}
              </span>
              <span className="text-[10px] font-bold" style={{ color: COLORS.textMuted }}>
                {stat.label}
              </span>
            </div>
          ))}
        </div>

        {sent ? (
          <div
            className="flex flex-col gap-2 rounded-2xl p-4"
            style={{ background: "rgba(255,111,34,0.10)", border: "1px solid rgba(255,111,34,0.35)" }}
          >
            <p
              className="text-[11px] font-bold uppercase tracking-[1.1px]"
              style={{ color: COLORS.primaryBright }}
            >
              What this changed
            </p>
            <p className="text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
              {attribution(debrief, { allRepsHit, nextDay: "Next session" })}
            </p>
          </div>
        ) : (
          <>
            {/* Q1: effort, always */}
            <DebriefCard
              title="How hard was that, honestly?"
              hint="Real answers get you better programming. We're not grading you."
            >
              <ChipGrid
                options={EFFORT_BANDS.map((b) => ({ key: b.key, label: b.label }))}
                value={debrief.effort}
                onChange={(v) => setDebrief((d) => ({ ...d, effort: v }))}
                columns={2}
              />
            </DebriefCard>

            {/* Q2: load calibration, always */}
            <DebriefCard title="The weights today felt...">
              <ChipGrid
                options={LOAD_FEEL.map((l) => ({ key: l.key, label: l.label }))}
                value={debrief.loadFeel}
                onChange={(v) => setDebrief((d) => ({ ...d, loadFeel: v }))}
              />
            </DebriefCard>

            {/* Q3: pain, one tap to clear */}
            <DebriefCard
              title="Anything actually hurt? Not burn, not sore."
              hint="We'll swap it, not stop you."
            >
              {!painOpen ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPainOpen(false);
                      setDebrief((d) => ({ ...d, painExercise: null, painSeverity: null }));
                    }}
                    className="flex-1 rounded-xl py-2.5 text-[12px] font-bold"
                    style={{
                      background: debrief.painExercise ? COLORS.surfaceMuted : "rgba(49,196,141,0.12)",
                      border: `1px solid ${debrief.painExercise ? COLORS.borderSoft : "rgba(49,196,141,0.4)"}`,
                      color: debrief.painExercise ? COLORS.textSecondary : COLORS.success,
                    }}
                  >
                    All good
                  </button>
                  <button
                    type="button"
                    onClick={() => setPainOpen(true)}
                    className="flex-1 rounded-xl py-2.5 text-[12px] font-bold"
                    style={{
                      background: COLORS.surfaceMuted,
                      border: `1px solid ${COLORS.borderSoft}`,
                      color: COLORS.textSecondary,
                    }}
                  >
                    Yeah, something
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <ChipGrid
                    options={exercises.map((e) => ({ key: e.name, label: e.name }))}
                    value={debrief.painExercise}
                    onChange={(v) => setDebrief((d) => ({ ...d, painExercise: v }))}
                    columns={2}
                  />
                  {debrief.painExercise ? (
                    <ChipGrid
                      options={PAIN_SEVERITY.map((s) => ({ key: s.key, label: s.label }))}
                      value={debrief.painSeverity}
                      onChange={(v) => setDebrief((d) => ({ ...d, painSeverity: v }))}
                    />
                  ) : null}
                </div>
              )}
            </DebriefCard>

            {/* Q4: integrity, only when the session came up short */}
            {cutShort ? (
              <DebriefCard title="Looks like today got cut short. What happened?">
                <ChipGrid
                  options={CUT_REASONS.map((r) => ({ key: r.key, label: r.label }))}
                  value={debrief.cutReason}
                  onChange={(v) => setDebrief((d) => ({ ...d, cutReason: v }))}
                  columns={2}
                />
              </DebriefCard>
            ) : null}
          </>
        )}

        {sent ? (
          <button
            type="button"
            onClick={finish}
            className="rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90"
            style={{ background: COLORS.success, color: "#08130E" }}
          >
            Done
          </button>
        ) : (
          <button
            type="button"
            disabled={!debrief.effort || !debrief.loadFeel}
            onClick={() => setSent(true)}
            className="rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90 disabled:opacity-40"
            style={{ background: COLORS.success, color: "#08130E" }}
          >
            Save &amp; finish
          </button>
        )}
        <button
          type="button"
          onClick={finish}
          className="text-[13px] font-bold"
          style={{ color: COLORS.textMuted }}
        >
          {sent ? "Back to today" : "Skip this"}
        </button>
      </div>
    );
  }

  /* Rest overlay */
  if (rest) {
    const nextCursor = findCursor(exercises);
    const nextExercise = nextCursor ? exercises[nextCursor.ei] : null;
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-5 px-6">
        <p
          className="flex items-center gap-1.5 text-[13px] font-bold"
          style={{ color: COLORS.success }}
        >
          <Check size={14} strokeWidth={3} /> Set logged
        </p>

        {nextExercise ? (
          <div className="text-center">
            <p className="text-[10px] font-bold uppercase tracking-[1.2px]" style={{ color: COLORS.textMuted }}>
              Up next
            </p>
            <p className="text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
              {nextExercise.name}
            </p>
          </div>
        ) : null}
        <ProgressRing
          progress={rest.total > 0 ? rest.left / rest.total : 0}
          color={COLORS.primary}
          size={150}
          stroke={12}
          track="rgba(255,255,255,0.08)"
        >
          <span className="text-[36px] font-black tabular-nums" style={{ color: COLORS.textPrimary }}>
            {Math.floor(rest.left / 60)}:{String(rest.left % 60).padStart(2, "0")}
          </span>
          <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
            resting
          </span>
        </ProgressRing>

        <div className="flex gap-2">
          {[-15, 15].map((delta) => (
            <button
              key={delta}
              type="button"
              onClick={() =>
                setRest((r) =>
                  r
                    ? { ...r, left: Math.max(5, r.left + delta), total: Math.max(5, r.total + delta) }
                    : null,
                )
              }
              className="rounded-full px-4 py-2 text-[13px] font-bold"
              style={{ background: COLORS.surfaceStrong, color: COLORS.textSecondary }}
            >
              {delta > 0 ? "+15s" : "−15s"}
            </button>
          ))}
        </div>

        {rest.note ? (
          <p
            className="rounded-xl px-3 py-2.5 text-center text-[12px] font-medium leading-[17px]"
            style={{
              background: "rgba(255,111,34,0.10)",
              color: COLORS.textSecondary,
              border: "1px solid rgba(255,111,34,0.3)",
            }}
          >
            <span className="font-bold" style={{ color: COLORS.primaryBright }}>
              Next session:{" "}
            </span>
            {rest.note}
          </p>
        ) : null}

        <button
          type="button"
          onClick={() => setRest(null)}
          className="w-full rounded-xl py-3.5 text-[15px] font-bold"
          style={{ background: COLORS.primary, color: "#1A0A02" }}
        >
          I&apos;m ready to continue
        </button>
      </div>
    );
  }

  if (!cursor) return null; // finish modal effect will open

  const exercise = exercises[cursor.ei];
  const set = exercise.sets[cursor.si];
  const canLog = setIsLoggable(set);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-1">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[1.4px]" style={{ color: COLORS.primary }}>
            {day.name} · {clock}
          </p>
          <h1 className="truncate text-[20px] font-black tracking-[-0.5px]" style={{ color: COLORS.textPrimary }}>
            {doneSets} of {totalSets} sets
          </h1>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="shrink-0 rounded-full px-4 py-2 text-[13px] font-bold"
          style={{ background: COLORS.surfaceStrong, color: COLORS.textSecondary }}
        >
          Exit
        </button>
      </div>

      {/* Exercise strip */}
      <div className="flex gap-1.5 overflow-x-auto px-4 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {exercises.map((ex, i) => {
          const exDone = ex.sets.every((s) => s.completed || s.skipped);
          const isCurrent = i === cursor.ei;
          return (
            <span
              key={ex.name}
              className="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold"
              style={{
                background: isCurrent
                  ? "rgba(255,111,34,0.16)"
                  : exDone
                    ? "rgba(49,196,141,0.12)"
                    : COLORS.surface,
                border: `1px solid ${isCurrent ? "rgba(255,111,34,0.5)" : exDone ? "rgba(49,196,141,0.35)" : COLORS.borderSoft}`,
                color: isCurrent ? COLORS.primaryBright : exDone ? COLORS.success : COLORS.textMuted,
              }}
            >
              <span className="block max-w-[140px] truncate">
                {i + 1}. {ex.name}
              </span>
            </span>
          );
        })}
      </div>

      {/* The set card */}
      <div className="flex-1 overflow-y-auto px-4 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div
          className="flex flex-col gap-3.5 rounded-3xl p-4"
          style={{ background: "#1c1815", border: `1px solid ${COLORS.border}` }}
        >
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[1.2px]" style={{ color: COLORS.textMuted }}>
              Exercise {cursor.ei + 1} of {exercises.length}
            </p>
            <h2 className="text-[20px] font-black tracking-[-0.4px]" style={{ color: COLORS.textPrimary }}>
              {exercise.name}
            </h2>
          </div>

          <div className="flex items-center justify-between">
            <span
              className="rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide"
              style={{ background: "rgba(255,111,34,0.16)", color: COLORS.primaryBright }}
            >
              Set {cursor.si + 1} of {exercise.sets.length}
            </span>
            {/* Progress dots */}
            <span className="flex items-center gap-1.5">
              {exercise.sets.map((s, i) => (
                <span
                  key={i}
                  className="h-2 w-2 rounded-full"
                  style={{
                    background: s.completed
                      ? COLORS.success
                      : s.skipped
                        ? COLORS.textMuted
                        : i === cursor.si
                          ? COLORS.primary
                          : COLORS.surfaceStrong,
                  }}
                />
              ))}
            </span>
          </div>

          <div className="flex gap-2">
            <BigInput
              label="WEIGHT"
              unit="lb"
              value={set.loggedWeight}
              placeholder={String(exercise.weight)}
              last={exercise.last ? String(exercise.last.weight) : null}
              onChange={(v) => updateSet({ loggedWeight: v.replace(/[^0-9.]/g, "") })}
            />
            <BigInput
              label="REPS"
              unit={`target ${set.target}`}
              value={set.loggedReps}
              placeholder={String(set.target)}
              last={exercise.last ? String(exercise.last.reps) : null}
              onChange={(v) => updateSet({ loggedReps: v.replace(/\D/g, "") })}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold" style={{ color: COLORS.textMuted }}>
              RIR
            </span>
            <div className="flex flex-1 gap-1.5">
              {RIR_CHOICES.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  onClick={() => updateSet({ rir: set.rir === choice ? "" : choice })}
                  className="flex-1 rounded-lg py-1.5 text-[12px] font-bold transition-colors"
                  style={{
                    background: set.rir === choice ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                    border: `1px solid ${set.rir === choice ? "rgba(255,111,34,0.5)" : "transparent"}`,
                    color: set.rir === choice ? COLORS.primaryBright : COLORS.textSecondary,
                  }}
                >
                  {choice}
                </button>
              ))}
            </div>
          </div>

          <p className="text-[10px] font-medium" style={{ color: COLORS.textMuted }}>
            Range {exercise.repLo}-{exercise.repHi} · hit {set.target} on every set to progress
          </p>
        </div>
      </div>

      {/* Bottom controls */}
      <div className="flex items-center gap-2 px-4 pb-4">
        <button
          type="button"
          onClick={goBack}
          aria-label="Previous set"
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
          style={{ background: COLORS.surfaceStrong }}
        >
          <ChevronLeft size={20} style={{ color: COLORS.textSecondary }} />
        </button>
        <button
          type="button"
          onClick={() => commitSet(true)}
          className="rounded-xl px-4 py-3.5 text-[13px] font-bold"
          style={{ background: COLORS.surfaceMuted, color: COLORS.textMuted }}
        >
          Skip
        </button>
        <button
          type="button"
          disabled={!canLog}
          onClick={() => commitSet(false)}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          style={{ background: COLORS.primary, color: "#1A0A02" }}
        >
          <Check size={17} strokeWidth={3} /> Log set
        </button>
      </div>
    </div>
  );
}

function DebriefCard({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="flex flex-col gap-2.5 rounded-2xl p-3.5"
      style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
    >
      <div>
        <p className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
          {title}
        </p>
        {hint ? (
          <p className="mt-0.5 text-[11px] font-medium leading-[15px]" style={{ color: COLORS.textMuted }}>
            {hint}
          </p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function ChipGrid({
  options,
  value,
  onChange,
  columns = 1,
}: {
  options: { key: string; label: string }[];
  value: string | null;
  onChange: (v: string) => void;
  columns?: 1 | 2;
}) {
  return (
    <div className={columns === 2 ? "grid grid-cols-2 gap-2" : "flex gap-2"}>
      {options.map((option) => {
        const active = option.key === value;
        return (
          <button
            key={option.key}
            type="button"
            onClick={() => onChange(option.key)}
            className="flex-1 rounded-xl px-2 py-2.5 text-[12px] font-bold transition-colors"
            style={{
              background: active ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
              border: `1px solid ${active ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
              color: active ? COLORS.primaryBright : COLORS.textSecondary,
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function BigInput({
  label,
  unit,
  value,
  placeholder,
  last,
  onChange,
}: {
  label: string;
  unit: string;
  value: string;
  placeholder: string;
  last: string | null;
  onChange: (v: string) => void;
}) {
  return (
    <label
      className="flex flex-1 flex-col gap-1 rounded-2xl px-3.5 py-3"
      style={{ background: COLORS.surfaceMuted, border: `1px solid ${COLORS.borderSoft}` }}
    >
      <span className="flex items-baseline justify-between">
        <span className="text-[10px] font-black uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
          {label}
        </span>
        <span className="text-[9px] font-bold" style={{ color: "#524B45" }}>
          {unit}
        </span>
      </span>
      <input
        inputMode="decimal"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full bg-transparent text-[32px] font-black tabular-nums outline-none"
        style={{ color: COLORS.textPrimary }}
      />
      {last ? (
        <span className="text-[10px] font-bold" style={{ color: COLORS.textMuted }}>
          LAST {last}
        </span>
      ) : null}
    </label>
  );
}
