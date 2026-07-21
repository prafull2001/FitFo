"use client";

import { Check, ChevronLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { nextPrescription, type PlannedDay } from "@/lib/demoProgram";

import { COLORS } from "./demoTheme";
import { ProgressRing } from "./demoShared";

/**
 * Web port of the mobile in-workout tracker (ActiveWorkoutScreen +
 * WorkoutSetCard + WorkoutRestOverlay): one set at a time, weight/reps/RIR
 * per set, LAST-session values, rest countdown between sets, cursor-driven
 * advance, and a finish summary with volume + S–F self-grade.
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

function buildSession(day: PlannedDay): SessionExercise[] {
  return day.exercises.map((exercise) => {
    // Current rep target: continue from last session inside the range.
    const target = Math.max(
      exercise.repLo,
      Math.min(exercise.repHi, exercise.last?.reps ?? exercise.repLo),
    );
    return {
      name: exercise.name,
      weight: exercise.weight,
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

const GRADES = ["S", "A", "B", "C", "D", "F"];
const RIR_CHOICES = ["0", "1", "2", "3", "4+"];

export function WorkoutSession({
  day,
  onFinish,
  onExit,
}: {
  day: PlannedDay;
  onFinish: () => void;
  onExit: () => void;
}) {
  const [exercises, setExercises] = useState<SessionExercise[]>(() => buildSession(day));
  const [rest, setRest] = useState<{ total: number; left: number; note: string | null } | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);
  const [grade, setGrade] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const startRef = useRef(Date.now());

  useEffect(() => {
    const id = setInterval(
      () => setElapsed(Math.floor((Date.now() - startRef.current) / 1000)),
      1000,
    );
    return () => clearInterval(id);
  }, []);

  // Rest countdown tick.
  useEffect(() => {
    if (!rest) return;
    if (rest.left <= 0) {
      setRest(null);
      return;
    }
    const id = setTimeout(() => setRest((r) => (r ? { ...r, left: r.left - 1 } : null)), 1000);
    return () => clearTimeout(id);
  }, [rest]);

  const cursor = useMemo(() => findCursor(exercises), [exercises]);
  const totalSets = exercises.reduce((n, ex) => n + ex.sets.length, 0);
  const doneSets = exercises.reduce(
    (n, ex) => n + ex.sets.filter((s) => s.completed).length,
    0,
  );

  useEffect(() => {
    if (!cursor && !rest) setFinishOpen(true);
  }, [cursor, rest]);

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

  const commitSet = (skipped: boolean) => {
    if (!cursor) return;
    const exercise = exercises[cursor.ei];
    const set = exercise.sets[cursor.si];
    const finalWeight = set.loggedWeight.trim() || String(exercise.weight);
    const finalReps = set.loggedReps.trim() || String(set.target);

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
      const [s1, s2] = updated.sets;
      note = nextPrescription(
        {
          name: updated.name,
          sets: 2,
          repLo: updated.repLo,
          repHi: updated.repHi,
          weight: updated.weight,
          last: updated.last,
        },
        parseInt(s1?.loggedReps || "0", 10),
        parseInt(s2?.loggedReps || s1?.loggedReps || "0", 10),
        set.target,
      ).note;
    }

    // Rest only when another set remains (mobile drops rest at the end).
    if (findCursor(nextExercises)) {
      setRest({ total: exercise.restSeconds, left: exercise.restSeconds, note });
    }
  };

  const goBack = () => {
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
      return prev;
    });
    setFinishOpen(false);
  };

  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  /* Finish modal */
  if (finishOpen) {
    const volume = Math.round(computeVolume(exercises));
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

        <div
          className="flex flex-col gap-2.5 rounded-2xl p-3.5"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
            How did it feel?
          </span>
          <div className="flex gap-1.5">
            {GRADES.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGrade(g)}
                className="flex-1 rounded-xl py-2.5 text-[15px] font-black transition-colors"
                style={{
                  background: grade === g ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                  border: `1px solid ${grade === g ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                  color: grade === g ? COLORS.primaryBright : COLORS.textSecondary,
                }}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onFinish}
          className="rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90"
          style={{ background: COLORS.success, color: "#08130E" }}
        >
          Save &amp; finish
        </button>
        <button
          type="button"
          onClick={goBack}
          className="text-[13px] font-bold"
          style={{ color: COLORS.textMuted }}
        >
          Keep going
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
        <p className="text-[13px] font-bold" style={{ color: COLORS.success }}>
          Set logged ✓
        </p>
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
              Autopilot:{" "}
            </span>
            {rest.note}
          </p>
        ) : null}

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
              {i + 1}. {ex.name.split(" ").slice(0, 2).join(" ")}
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

          {exercise.last ? (
            <p className="text-[11px] font-bold" style={{ color: COLORS.textMuted }}>
              LAST · {exercise.last.weight} lb × {exercise.last.reps}
            </p>
          ) : null}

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

          <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.textMuted }}>
            Rep range {exercise.repLo}–{exercise.repHi}. Hit {set.target} on both sets and the
            target climbs; top out the range and the weight goes up.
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
          onClick={() => commitSet(false)}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90"
          style={{ background: COLORS.primary, color: "#1A0A02" }}
        >
          <Check size={17} strokeWidth={3} /> Log set
        </button>
      </div>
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
        <span className="text-[10px] font-bold" style={{ color: "#524B45" }}>
          LAST {last}
        </span>
      ) : null}
    </label>
  );
}
