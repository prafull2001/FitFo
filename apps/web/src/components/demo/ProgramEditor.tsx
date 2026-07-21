"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Minus,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  EXERCISE_LIBRARY,
  blankDay,
  defaultPrescription,
  type PlannedDay,
  type PlannedExercise,
} from "@/lib/demoProgram";

import { COLORS } from "./demoTheme";
import { ScreenHeader } from "./demoShared";

/**
 * Program management: see every day, edit any session (swap exercises, change
 * sets and rep ranges, reorder, remove), add days, or wipe it and build a
 * program from scratch. Changes are local to the demo session.
 */
export function ProgramEditor({
  programName,
  days,
  onChange,
  onBack,
}: {
  programName: string;
  days: PlannedDay[];
  onChange: (next: PlannedDay[]) => void;
  onBack: () => void;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const [confirmScratch, setConfirmScratch] = useState(false);

  if (editing != null && days[editing]) {
    return (
      <DayEditor
        day={days[editing]}
        onChange={(next) => onChange(days.map((d, i) => (i === editing ? next : d)))}
        onDelete={
          days.length > 1
            ? () => {
                onChange(days.filter((_, i) => i !== editing));
                setEditing(null);
              }
            : undefined
        }
        onBack={() => setEditing(null)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader eyebrow="Your program" title={programName} onBack={onBack} />

      <div className="flex flex-col gap-2.5 px-4">
        {days.map((day, i) => {
          const setCount = day.exercises.reduce((n, e) => n + e.sets, 0);
          return (
            <button
              key={`${day.name}-${i}`}
              type="button"
              onClick={() => setEditing(i)}
              className="flex items-center gap-3 rounded-xl p-3 text-left transition-opacity active:opacity-90"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-[13px] font-black"
                style={{ background: "rgba(255,111,34,0.14)", color: COLORS.primaryBright }}
              >
                D{i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {day.name}
                </span>
                <span className="block text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                  {day.exercises.length} exercise{day.exercises.length === 1 ? "" : "s"} · {setCount}{" "}
                  sets
                </span>
              </span>
              <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => onChange([...days, blankDay(days.length)])}
          className="flex items-center justify-center gap-2 rounded-xl py-3 text-[13px] font-bold"
          style={{
            background: COLORS.surface,
            border: `1px dashed ${COLORS.border}`,
            color: COLORS.textSecondary,
          }}
        >
          <Plus size={15} /> Add a training day
        </button>

        {confirmScratch ? (
          <div
            className="flex flex-col gap-2.5 rounded-xl p-3.5"
            style={{ background: COLORS.surface, border: "1px solid rgba(255,111,34,0.45)" }}
          >
            <p className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
              Clear this program and start from scratch?
            </p>
            <p className="text-[12px] font-medium leading-[16px]" style={{ color: COLORS.textMuted }}>
              You&apos;ll get one empty day to build on. Your logged history stays.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmScratch(false)}
                className="flex-1 rounded-xl py-2.5 text-[13px] font-bold"
                style={{ background: COLORS.surfaceMuted, color: COLORS.textMuted }}
              >
                Keep it
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange([blankDay(0)]);
                  setConfirmScratch(false);
                  setEditing(0);
                }}
                className="flex-1 rounded-xl py-2.5 text-[13px] font-bold"
                style={{ background: COLORS.primary, color: "#1A0A02" }}
              >
                Start fresh
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmScratch(true)}
            className="rounded-xl py-3 text-[13px] font-bold"
            style={{ background: COLORS.surfaceMuted, color: COLORS.textMuted }}
          >
            Build a program from scratch
          </button>
        )}

        <p className="px-1 text-center text-[11px] font-medium leading-[15px]" style={{ color: COLORS.textMuted }}>
          Edit anything you want. Progression keeps running on every exercise you keep, and new
          ones start tracking from your first logged set.
        </p>
      </div>
    </div>
  );
}

/** One session: rename, reorder, retune, add and remove exercises. */
function DayEditor({
  day,
  onChange,
  onDelete,
  onBack,
}: {
  day: PlannedDay;
  onChange: (next: PlannedDay) => void;
  onDelete?: () => void;
  onBack: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [swapIndex, setSwapIndex] = useState<number | null>(null);

  const setExercise = (i: number, patch: Partial<PlannedExercise>) =>
    onChange({
      ...day,
      exercises: day.exercises.map((e, j) => (j === i ? { ...e, ...patch } : e)),
    });

  const move = (i: number, dir: -1 | 1) => {
    const next = [...day.exercises];
    const target = i + dir;
    if (target < 0 || target >= next.length) return;
    [next[i], next[target]] = [next[target], next[i]];
    onChange({ ...day, exercises: next });
  };

  if (picking || swapIndex != null) {
    return (
      <ExercisePicker
        title={swapIndex != null ? "Swap exercise" : "Add exercise"}
        onPick={(name) => {
          if (swapIndex != null) {
            // Keep the prescription, change the movement — a swap, not a reset.
            setExercise(swapIndex, { name, weight: 0, last: null });
            setSwapIndex(null);
          } else {
            onChange({ ...day, exercises: [...day.exercises, defaultPrescription(name)] });
            setPicking(false);
          }
        }}
        onBack={() => {
          setPicking(false);
          setSwapIndex(null);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader eyebrow="Edit session" title={day.name} onBack={onBack} />

      <div className="flex flex-col gap-2.5 px-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
            Session name
          </span>
          <input
            value={day.name}
            onChange={(e) => onChange({ ...day, name: e.target.value })}
            className="w-full rounded-xl px-3 py-2.5 text-[15px] font-bold outline-none"
            style={{
              background: COLORS.surfaceMuted,
              color: COLORS.textPrimary,
              border: `1px solid ${COLORS.borderSoft}`,
            }}
          />
        </label>

        {day.exercises.length === 0 ? (
          <p
            className="rounded-xl py-6 text-center text-[13px] font-medium"
            style={{ background: COLORS.surface, color: COLORS.textMuted, border: `1px dashed ${COLORS.border}` }}
          >
            Empty session. Add your first exercise below.
          </p>
        ) : null}

        {day.exercises.map((exercise, i) => (
          <div
            key={`${exercise.name}-${i}`}
            className="flex flex-col gap-2.5 rounded-xl p-3.5"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {exercise.name}
                </span>
                <button
                  type="button"
                  onClick={() => setSwapIndex(i)}
                  className="mt-0.5 text-[11px] font-bold"
                  style={{ color: COLORS.primaryBright }}
                >
                  Swap exercise
                </button>
              </span>
              <span className="flex shrink-0 gap-1">
                <IconBtn label="Move up" onClick={() => move(i, -1)} disabled={i === 0}>
                  <ArrowUp size={14} />
                </IconBtn>
                <IconBtn
                  label="Move down"
                  onClick={() => move(i, 1)}
                  disabled={i === day.exercises.length - 1}
                >
                  <ArrowDown size={14} />
                </IconBtn>
                <IconBtn
                  label="Remove"
                  onClick={() =>
                    onChange({ ...day, exercises: day.exercises.filter((_, j) => j !== i) })
                  }
                >
                  <Trash2 size={14} />
                </IconBtn>
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Stepper
                label="Sets"
                value={exercise.sets}
                onChange={(v) => setExercise(i, { sets: Math.max(1, Math.min(6, v)) })}
              />
              <div className="flex flex-1 flex-col gap-1">
                <span className="text-[10px] font-bold uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
                  Rep range
                </span>
                <div className="flex items-center gap-1.5">
                  <NumField
                    value={exercise.repLo}
                    onChange={(v) => setExercise(i, { repLo: Math.min(v, exercise.repHi) })}
                  />
                  <span className="text-[12px] font-bold" style={{ color: COLORS.textMuted }}>
                    –
                  </span>
                  <NumField
                    value={exercise.repHi}
                    onChange={(v) => setExercise(i, { repHi: Math.max(v, exercise.repLo) })}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
                  Start lb
                </span>
                <NumField
                  value={exercise.weight}
                  onChange={(v) => setExercise(i, { weight: Math.max(0, v) })}
                  wide
                />
              </div>
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() => setPicking(true)}
          className="flex items-center justify-center gap-2 rounded-xl py-3 text-[13px] font-bold"
          style={{ background: COLORS.primary, color: "#1A0A02" }}
        >
          <Plus size={15} strokeWidth={2.5} /> Add exercise
        </button>

        {onDelete ? (
          <button
            type="button"
            onClick={onDelete}
            className="rounded-xl py-2.5 text-[12px] font-bold"
            style={{ background: COLORS.surfaceMuted, color: COLORS.textMuted }}
          >
            Delete this day
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Grouped, searchable movement list. */
function ExercisePicker({
  title,
  onPick,
  onBack,
}: {
  title: string;
  onPick: (name: string) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return EXERCISE_LIBRARY;
    return EXERCISE_LIBRARY.map((g) => ({
      ...g,
      items: g.items.filter((item) => item.toLowerCase().includes(q)),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader eyebrow="Library" title={title} onBack={onBack} />

      <div className="flex flex-col gap-2.5 px-4">
        <div
          className="flex items-center gap-2 rounded-xl px-3 py-2.5"
          style={{ background: COLORS.surfaceMuted, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <Search size={15} style={{ color: COLORS.textMuted }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search movements"
            className="min-w-0 flex-1 bg-transparent text-[13px] font-medium outline-none"
            style={{ color: COLORS.textPrimary }}
          />
        </div>

        {groups.map((group) => (
          <div key={group.group} className="flex flex-col gap-1.5">
            <span
              className="px-1 text-[10px] font-bold uppercase tracking-[1.1px]"
              style={{ color: COLORS.textMuted }}
            >
              {group.group}
            </span>
            {group.items.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => onPick(item)}
                className="flex items-center justify-between rounded-xl px-3 py-2.5 text-left"
                style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
              >
                <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {item}
                </span>
                <Plus size={15} style={{ color: COLORS.primaryBright }} />
              </button>
            ))}
          </div>
        ))}

        {groups.length === 0 ? (
          <p className="py-6 text-center text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
            Nothing matches that search.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function IconBtn({
  children,
  label,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="flex h-8 w-8 items-center justify-center rounded-lg disabled:opacity-30"
      style={{ background: COLORS.surfaceMuted, color: COLORS.textSecondary }}
    >
      {children}
    </button>
  );
}

function Stepper({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] font-bold uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
        {label}
      </span>
      <div className="flex items-center gap-1">
        <IconBtn label="Fewer sets" onClick={() => onChange(value - 1)}>
          <Minus size={14} />
        </IconBtn>
        <span
          className="w-6 text-center text-[15px] font-black tabular-nums"
          style={{ color: COLORS.textPrimary }}
        >
          {value}
        </span>
        <IconBtn label="More sets" onClick={() => onChange(value + 1)}>
          <Plus size={14} />
        </IconBtn>
      </div>
    </div>
  );
}

function NumField({
  value,
  onChange,
  wide = false,
}: {
  value: number;
  onChange: (v: number) => void;
  wide?: boolean;
}) {
  return (
    <input
      inputMode="numeric"
      value={value}
      onChange={(e) => onChange(parseInt(e.target.value.replace(/\D/g, ""), 10) || 0)}
      className={`${wide ? "w-16" : "w-11"} rounded-lg px-2 py-1.5 text-center text-[13px] font-bold tabular-nums outline-none`}
      style={{
        background: COLORS.surfaceMuted,
        color: COLORS.textPrimary,
        border: `1px solid ${COLORS.borderSoft}`,
      }}
    />
  );
}
