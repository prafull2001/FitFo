"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, Dumbbell, Plus, Trash2 } from "lucide-react";

import {
  createProgram,
  fetchClientPrograms,
  fetchTemplates,
  updateProgram,
  type CoachProgram,
  type CohortClient,
  type ProgramWeek,
} from "@/lib/coachingApi";
import { ClientPicker } from "./ClientPicker";

// ── Draft model ─────────────────────────────────────────────────────────
interface DraftExercise {
  name: string;
  sets: string;
  reps: string;
  notes: string;
}
interface DraftWorkout {
  name: string;
  exercises: DraftExercise[];
}
interface DraftWeek {
  label: string;
  workouts: DraftWorkout[];
}
interface Draft {
  id: string | null;
  name: string;
  description: string;
  weeks: DraftWeek[];
}

type Step = "start" | "build" | "review" | "done";
type Mode = "client" | "template";

const emptyExercise = (): DraftExercise => ({ name: "", sets: "", reps: "", notes: "" });

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

function scaffold(weeks: number, daysPerWeek: number): DraftWeek[] {
  return Array.from({ length: Math.max(1, weeks) }, (_, wi) => ({
    label: `Week ${wi + 1}`,
    workouts: Array.from({ length: Math.max(1, daysPerWeek) }, (_, di) => ({
      name: `Day ${di + 1}`,
      exercises: [emptyExercise()],
    })),
  }));
}

function programToWeeks(p: CoachProgram): DraftWeek[] {
  return (p.weeks ?? []).map((w, wi) => ({
    label: w.label || `Week ${w.week ?? wi + 1}`,
    workouts: (w.workouts ?? []).map((d, di) => ({
      name: d.name || `Day ${d.day ?? di + 1}`,
      exercises: (d.exercises ?? []).map((e) => ({
        name: e.name ?? "",
        sets: e.sets ?? "",
        reps: e.reps ?? "",
        notes: e.notes ?? "",
      })),
    })),
  }));
}

function draftToWeeks(d: Draft): ProgramWeek[] {
  return d.weeks.map((w, wi) => ({
    week: wi + 1,
    label: w.label.trim() || `Week ${wi + 1}`,
    workouts: w.workouts.map((day, di) => ({
      day: di + 1,
      name: day.name.trim() || `Day ${di + 1}`,
      exercises: day.exercises
        .filter((e) => e.name.trim())
        .map((e) => ({
          name: e.name.trim(),
          sets: e.sets.trim(),
          reps: e.reps.trim(),
          notes: e.notes.trim(),
        })),
    })),
  }));
}

function countTotals(d: Draft) {
  let workouts = 0;
  let exercises = 0;
  for (const w of d.weeks) {
    workouts += w.workouts.length;
    for (const day of w.workouts) exercises += day.exercises.filter((e) => e.name.trim()).length;
  }
  return { weeks: d.weeks.length, workouts, exercises };
}

export function ProgramsPanel({ clients }: { clients: CohortClient[] }) {
  const [step, setStep] = useState<Step>("start");
  const [mode, setMode] = useState<Mode>(clients.length ? "client" : "template");
  const [clientId, setClientId] = useState<string>(clients[0]?.id ?? "");
  const [templates, setTemplates] = useState<CoachProgram[]>([]);
  const [startFrom, setStartFrom] = useState<string>("blank"); // "blank" | templateId
  const [weeksCount, setWeeksCount] = useState(4);
  const [daysPerWeek, setDaysPerWeek] = useState(3);

  const [existingActive, setExistingActive] = useState<CoachProgram | null>(null);
  const [draft, setDraft] = useState<Draft>({ id: null, name: "", description: "", weeks: [] });
  const [activeWeek, setActiveWeek] = useState(0);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchTemplates()
      .then((r) => setTemplates(r.templates))
      .catch(() => undefined);
  }, []);

  // When picking a client (on the start step), surface their active program.
  useEffect(() => {
    if (mode !== "client" || !clientId) {
      setExistingActive(null);
      return;
    }
    let cancelled = false;
    fetchClientPrograms(clientId)
      .then((r) => {
        if (!cancelled) setExistingActive(r.programs.find((p) => p.status === "active") ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mode, clientId]);

  const mutate = (fn: (d: Draft) => void) => {
    setDraft((prev) => {
      const next: Draft = JSON.parse(JSON.stringify(prev));
      fn(next);
      return next;
    });
  };

  const beginBuild = () => {
    setError(null);
    if (mode === "client" && !clientId) {
      setError("Pick a client first.");
      return;
    }
    const tpl = templates.find((t) => t.id === startFrom);
    setDraft({
      id: null,
      name: "",
      description: "",
      weeks: tpl ? programToWeeks(tpl) : scaffold(weeksCount, daysPerWeek),
    });
    setActiveWeek(0);
    setStep("build");
  };

  const editExisting = () => {
    if (!existingActive) return;
    setError(null);
    setDraft({
      id: existingActive.id,
      name: existingActive.name,
      description: existingActive.description ?? "",
      weeks: programToWeeks(existingActive),
    });
    setActiveWeek(0);
    setStep("build");
  };

  const publish = async () => {
    if (saving) return;
    if (!draft.name.trim()) {
      setError("Give the program a name.");
      setStep("build");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const weeks = draftToWeeks(draft);
      if (draft.id) {
        await updateProgram(draft.id, {
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
        });
      } else if (mode === "template") {
        await createProgram({ is_template: true, name: draft.name.trim(), weeks });
      } else {
        await createProgram({
          client_id: clientId,
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
          status: "active",
        });
      }
      if (mode === "template") {
        fetchTemplates()
          .then((r) => setTemplates(r.templates))
          .catch(() => undefined);
      }
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to publish.");
    } finally {
      setSaving(false);
    }
  };

  const resetFlow = () => {
    setDraft({ id: null, name: "", description: "", weeks: [] });
    setStartFrom("blank");
    setStep("start");
    setError(null);
  };

  const totals = useMemo(() => countTotals(draft), [draft]);
  const targetLabel =
    mode === "template"
      ? "Template"
      : clientLabel(clients.find((c) => c.id === clientId) ?? {});

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Stepper step={step} />
      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      {step === "start" ? (
        <StartStep
          mode={mode}
          setMode={setMode}
          clients={clients}
          clientId={clientId}
          setClientId={setClientId}
          templates={templates}
          startFrom={startFrom}
          setStartFrom={setStartFrom}
          weeksCount={weeksCount}
          setWeeksCount={setWeeksCount}
          daysPerWeek={daysPerWeek}
          setDaysPerWeek={setDaysPerWeek}
          existingActive={existingActive}
          onEditExisting={editExisting}
          onBegin={beginBuild}
        />
      ) : step === "build" ? (
        <BuildStep
          draft={draft}
          activeWeek={activeWeek}
          setActiveWeek={setActiveWeek}
          mutate={mutate}
          targetLabel={targetLabel}
          onBack={() => setStep("start")}
          onReview={() => {
            if (!draft.name.trim()) {
              setError("Give the program a name.");
              return;
            }
            setError(null);
            setStep("review");
          }}
        />
      ) : step === "review" ? (
        <ReviewStep
          draft={draft}
          totals={totals}
          targetLabel={targetLabel}
          mode={mode}
          saving={saving}
          onBack={() => setStep("build")}
          onPublish={() => void publish()}
        />
      ) : (
        <DoneStep
          mode={mode}
          targetLabel={targetLabel}
          name={draft.name}
          onAnother={resetFlow}
          onEdit={() => setStep("build")}
        />
      )}
    </div>
  );
}

// ── Step indicator ──────────────────────────────────────────────────────
function Stepper({ step }: { step: Step }) {
  const steps: { key: Step; label: string }[] = [
    { key: "start", label: "Start" },
    { key: "build", label: "Build" },
    { key: "review", label: "Review" },
  ];
  const order: Step[] = ["start", "build", "review", "done"];
  const idx = order.indexOf(step);
  return (
    <div className="flex items-center gap-2">
      {steps.map((s, i) => {
        const sIdx = order.indexOf(s.key);
        const done = idx > sIdx;
        const active = step === s.key;
        return (
          <div key={s.key} className="flex items-center gap-2">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                active
                  ? "bg-primary text-black"
                  : done
                    ? "bg-primary-soft text-primary-soft-text"
                    : "bg-surface-muted text-text-muted"
              }`}
            >
              {done ? <Check size={13} /> : i + 1}
            </span>
            <span
              className={`text-sm font-medium ${
                active ? "text-text-primary" : "text-text-muted"
              }`}
            >
              {s.label}
            </span>
            {i < steps.length - 1 ? <span className="mx-1 text-text-muted">·</span> : null}
          </div>
        );
      })}
    </div>
  );
}

// ── Step 1: Start ───────────────────────────────────────────────────────
function StartStep(props: {
  mode: Mode;
  setMode: (m: Mode) => void;
  clients: CohortClient[];
  clientId: string;
  setClientId: (id: string) => void;
  templates: CoachProgram[];
  startFrom: string;
  setStartFrom: (v: string) => void;
  weeksCount: number;
  setWeeksCount: (n: number) => void;
  daysPerWeek: number;
  setDaysPerWeek: (n: number) => void;
  existingActive: CoachProgram | null;
  onEditExisting: () => void;
  onBegin: () => void;
}) {
  const {
    mode,
    setMode,
    clients,
    clientId,
    setClientId,
    templates,
    startFrom,
    setStartFrom,
    weeksCount,
    setWeeksCount,
    daysPerWeek,
    setDaysPerWeek,
    existingActive,
    onEditExisting,
    onBegin,
  } = props;
  const noClients = clients.length === 0;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border-soft bg-surface p-6">
        <h2
          className="text-xl font-bold text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          What are you making?
        </h2>

        {/* Mode toggle */}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <ModeCard
            active={mode === "client"}
            disabled={noClients}
            title="Client program"
            subtitle="Assign a plan to one client"
            onClick={() => setMode("client")}
          />
          <ModeCard
            active={mode === "template"}
            title="Template"
            subtitle="Reusable plan you can assign later"
            onClick={() => setMode("template")}
          />
        </div>

        {mode === "client" ? (
          <div className="mt-5">
            <span className="text-xs font-medium text-text-muted">Client</span>
            {noClients ? (
              <p className="mt-1 text-sm text-text-secondary">
                No clients yet — make a template, or add a client first.
              </p>
            ) : (
              <div className="mt-1.5">
                <ClientPicker clients={clients} value={clientId} onChange={setClientId} />
              </div>
            )}
            {existingActive ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft bg-surface-muted/40 px-4 py-3">
                <span className="text-sm text-text-secondary">
                  Active program:{" "}
                  <span className="font-semibold text-text-primary">{existingActive.name}</span>
                </span>
                <button
                  onClick={onEditExisting}
                  className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:text-text-primary"
                >
                  Edit current
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Starting point */}
      <div className="rounded-2xl border border-border-soft bg-surface p-6">
        <h3 className="text-sm font-semibold text-text-primary">Start from</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <StartFromCard
            active={startFrom === "blank"}
            title="Blank plan"
            subtitle="Build it from scratch"
            onClick={() => setStartFrom("blank")}
          />
          {templates.map((t) => (
            <StartFromCard
              key={t.id}
              active={startFrom === t.id}
              title={t.name}
              subtitle="From template"
              onClick={() => setStartFrom(t.id)}
            />
          ))}
        </div>

        {startFrom === "blank" ? (
          <div className="mt-4 flex flex-wrap gap-4">
            <NumberField label="Weeks" value={weeksCount} min={1} max={24} onChange={setWeeksCount} />
            <NumberField
              label="Days / week"
              value={daysPerWeek}
              min={1}
              max={7}
              onChange={setDaysPerWeek}
            />
          </div>
        ) : null}
      </div>

      <div className="flex justify-end">
        <button
          onClick={onBegin}
          disabled={mode === "client" && noClients}
          className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-black transition hover:bg-primary-bright disabled:opacity-50"
        >
          Start building →
        </button>
      </div>
    </div>
  );
}

// ── Step 2: Build ───────────────────────────────────────────────────────
function BuildStep(props: {
  draft: Draft;
  activeWeek: number;
  setActiveWeek: (n: number) => void;
  mutate: (fn: (d: Draft) => void) => void;
  targetLabel: string;
  onBack: () => void;
  onReview: () => void;
}) {
  const { draft, activeWeek, setActiveWeek, mutate, targetLabel, onBack, onReview } = props;
  const wi = Math.min(activeWeek, draft.weeks.length - 1);
  const week = draft.weeks[wi];

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border-soft bg-surface p-5">
        <p className="text-xs text-text-muted">
          For <span className="font-semibold text-text-secondary">{targetLabel}</span>
        </p>
        <input
          value={draft.name}
          onChange={(e) => mutate((d) => void (d.name = e.target.value))}
          placeholder="Program name (e.g. 8-Week Summer Cut)"
          className="mt-2 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-base font-semibold text-text-primary outline-none focus:border-primary"
          style={{ fontFamily: "var(--font-display)" }}
        />
      </div>

      {/* Week tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {draft.weeks.map((w, i) => (
          <button
            key={i}
            onClick={() => setActiveWeek(i)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              i === wi
                ? "bg-primary-soft text-primary-soft-text"
                : "border border-border-soft text-text-secondary hover:text-text-primary"
            }`}
          >
            {w.label || `Week ${i + 1}`}
          </button>
        ))}
        <button
          onClick={() =>
            mutate((d) => {
              d.weeks.push({
                label: `Week ${d.weeks.length + 1}`,
                workouts: [{ name: "Day 1", exercises: [emptyExercise()] }],
              });
            })
          }
          className="inline-flex items-center gap-1 rounded-lg border border-dashed border-border-soft px-3 py-1.5 text-sm font-medium text-text-muted hover:text-text-primary"
        >
          <Plus size={14} /> Week
        </button>
      </div>

      {/* Active week editor */}
      {week ? (
        <div className="rounded-2xl border border-border-soft bg-surface p-5">
          <div className="flex items-center gap-2">
            <input
              value={week.label}
              onChange={(e) => mutate((d) => void (d.weeks[wi].label = e.target.value))}
              className="flex-1 rounded-lg bg-transparent text-base font-bold text-text-primary outline-none"
              style={{ fontFamily: "var(--font-display)" }}
            />
            {draft.weeks.length > 1 ? (
              <button
                onClick={() =>
                  mutate((d) => {
                    d.weeks.splice(wi, 1);
                  })
                }
                className="rounded-md p-1.5 text-text-muted hover:text-red-400"
                aria-label="Remove week"
              >
                <Trash2 size={16} />
              </button>
            ) : null}
          </div>

          <div className="mt-3 space-y-3">
            {week.workouts.map((day, di) => (
              <div key={di} className="rounded-xl border border-border-soft bg-surface-muted/40 p-4">
                <div className="flex items-center gap-2">
                  <Dumbbell size={15} className="text-primary" />
                  <input
                    value={day.name}
                    onChange={(e) =>
                      mutate((d) => void (d.weeks[wi].workouts[di].name = e.target.value))
                    }
                    placeholder="Day name (e.g. Lower body)"
                    className="flex-1 rounded-lg bg-transparent text-sm font-semibold text-text-primary outline-none"
                  />
                  <button
                    onClick={() => mutate((d) => void d.weeks[wi].workouts.splice(di, 1))}
                    className="rounded-md p-1 text-text-muted hover:text-red-400"
                    aria-label="Remove day"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <div className="mt-3 space-y-2">
                  <div className="hidden gap-2 px-1 text-[10px] font-semibold uppercase tracking-wide text-text-muted sm:grid sm:grid-cols-[1fr_56px_72px_1fr_24px]">
                    <span>Exercise</span>
                    <span>Sets</span>
                    <span>Reps</span>
                    <span>Notes</span>
                    <span />
                  </div>
                  {day.exercises.map((ex, ei) => (
                    <div
                      key={ei}
                      className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_56px_72px_1fr_24px]"
                    >
                      <input
                        value={ex.name}
                        onChange={(e) =>
                          mutate(
                            (d) =>
                              void (d.weeks[wi].workouts[di].exercises[ei].name = e.target.value),
                          )
                        }
                        placeholder="Exercise"
                        className={exInput}
                      />
                      <input
                        value={ex.sets}
                        onChange={(e) =>
                          mutate(
                            (d) =>
                              void (d.weeks[wi].workouts[di].exercises[ei].sets = e.target.value),
                          )
                        }
                        placeholder="Sets"
                        className={exInput}
                      />
                      <input
                        value={ex.reps}
                        onChange={(e) =>
                          mutate(
                            (d) =>
                              void (d.weeks[wi].workouts[di].exercises[ei].reps = e.target.value),
                          )
                        }
                        placeholder="Reps"
                        className={exInput}
                      />
                      <input
                        value={ex.notes}
                        onChange={(e) =>
                          mutate(
                            (d) =>
                              void (d.weeks[wi].workouts[di].exercises[ei].notes = e.target.value),
                          )
                        }
                        placeholder="Notes"
                        className={exInput}
                      />
                      <button
                        onClick={() =>
                          mutate((d) => void d.weeks[wi].workouts[di].exercises.splice(ei, 1))
                        }
                        className="flex items-center justify-center text-text-muted hover:text-red-400"
                        aria-label="Remove exercise"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                  <button
                    onClick={() =>
                      mutate((d) => void d.weeks[wi].workouts[di].exercises.push(emptyExercise()))
                    }
                    className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:text-primary-bright"
                  >
                    <Plus size={13} /> Exercise
                  </button>
                </div>
              </div>
            ))}
            <button
              onClick={() =>
                mutate((d) =>
                  void d.weeks[wi].workouts.push({
                    name: `Day ${week.workouts.length + 1}`,
                    exercises: [emptyExercise()],
                  }),
                )
              }
              className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:text-primary-bright"
            >
              <Plus size={14} /> Day
            </button>
          </div>
        </div>
      ) : null}

      <div className="flex items-center justify-between">
        <button
          onClick={onBack}
          className="rounded-xl border border-border-soft px-4 py-2.5 text-sm font-medium text-text-secondary transition hover:text-text-primary"
        >
          ← Back
        </button>
        <button
          onClick={onReview}
          className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
        >
          Review →
        </button>
      </div>
    </div>
  );
}

// ── Step 3: Review ──────────────────────────────────────────────────────
function ReviewStep(props: {
  draft: Draft;
  totals: { weeks: number; workouts: number; exercises: number };
  targetLabel: string;
  mode: Mode;
  saving: boolean;
  onBack: () => void;
  onPublish: () => void;
}) {
  const { draft, totals, targetLabel, mode, saving, onBack, onPublish } = props;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border-soft bg-surface p-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">
          {mode === "template" ? "Template" : `For ${targetLabel}`}
        </p>
        <h2
          className="mt-1 text-2xl font-bold text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {draft.name || "Untitled program"}
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <Chip>{totals.weeks} weeks</Chip>
          <Chip>{totals.workouts} workouts</Chip>
          <Chip>{totals.exercises} exercises</Chip>
        </div>
      </div>

      <div className="space-y-3">
        {draft.weeks.map((w, wi) => (
          <div key={wi} className="rounded-2xl border border-border-soft bg-surface p-5">
            <h3 className="font-bold text-text-primary" style={{ fontFamily: "var(--font-display)" }}>
              {w.label || `Week ${wi + 1}`}
            </h3>
            <div className="mt-3 space-y-3">
              {w.workouts.map((day, di) => (
                <div key={di}>
                  <p className="text-sm font-semibold text-text-secondary">{day.name}</p>
                  <ul className="mt-1 space-y-1">
                    {day.exercises.filter((e) => e.name.trim()).length === 0 ? (
                      <li className="text-xs text-text-muted">No exercises</li>
                    ) : (
                      day.exercises
                        .filter((e) => e.name.trim())
                        .map((e, ei) => (
                          <li key={ei} className="text-sm text-text-primary">
                            {e.name}
                            <span className="text-text-muted">
                              {e.sets || e.reps ? `  ·  ${e.sets || "?"} × ${e.reps || "?"}` : ""}
                              {e.notes ? `  ·  ${e.notes}` : ""}
                            </span>
                          </li>
                        ))
                    )}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <button
          onClick={onBack}
          className="rounded-xl border border-border-soft px-4 py-2.5 text-sm font-medium text-text-secondary transition hover:text-text-primary"
        >
          ← Keep editing
        </button>
        <button
          onClick={onPublish}
          disabled={saving}
          className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright disabled:opacity-50"
        >
          {saving ? "Publishing…" : mode === "template" ? "Save template" : "Publish & assign"}
        </button>
      </div>
    </div>
  );
}

// ── Step 4: Done ────────────────────────────────────────────────────────
function DoneStep(props: {
  mode: Mode;
  targetLabel: string;
  name: string;
  onAnother: () => void;
  onEdit: () => void;
}) {
  const { mode, targetLabel, name, onAnother, onEdit } = props;
  return (
    <div className="rounded-2xl border border-border-soft bg-surface p-10 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary text-black">
        <Check size={28} />
      </div>
      <h2
        className="mt-4 text-2xl font-bold text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {mode === "template" ? "Template saved" : "Program published"}
      </h2>
      <p className="mt-2 text-sm text-text-secondary">
        {mode === "template" ? (
          <>&ldquo;{name}&rdquo; is ready to assign to any client.</>
        ) : (
          <>
            &ldquo;{name}&rdquo; is now {targetLabel}&apos;s active program.
          </>
        )}
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <button
          onClick={onEdit}
          className="rounded-xl border border-border-soft px-4 py-2.5 text-sm font-medium text-text-secondary transition hover:text-text-primary"
        >
          Keep editing
        </button>
        <button
          onClick={onAnother}
          className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
        >
          Make another
        </button>
      </div>
    </div>
  );
}

// ── Small UI bits ───────────────────────────────────────────────────────
function ModeCard(props: {
  active: boolean;
  disabled?: boolean;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={props.onClick}
      disabled={props.disabled}
      className={`rounded-xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${
        props.active
          ? "border-primary bg-primary-soft"
          : "border-border-soft bg-surface-muted/40 hover:border-primary/40"
      }`}
    >
      <p className="font-semibold text-text-primary">{props.title}</p>
      <p className="mt-0.5 text-xs text-text-muted">{props.subtitle}</p>
    </button>
  );
}

function StartFromCard(props: {
  active: boolean;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={props.onClick}
      className={`rounded-xl border p-3 text-left transition ${
        props.active
          ? "border-primary bg-primary-soft"
          : "border-border-soft bg-surface-muted/40 hover:border-primary/40"
      }`}
    >
      <p className="truncate text-sm font-semibold text-text-primary">{props.title}</p>
      <p className="mt-0.5 text-xs text-text-muted">{props.subtitle}</p>
    </button>
  );
}

function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="text-xs font-medium text-text-muted">
      {props.label}
      <input
        type="number"
        min={props.min}
        max={props.max}
        value={props.value}
        onChange={(e) => {
          const n = parseInt(e.target.value, 10);
          if (Number.isFinite(n)) props.onChange(Math.min(props.max, Math.max(props.min, n)));
        }}
        className="mt-1.5 block w-24 rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
      />
    </label>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full bg-surface-muted px-3 py-1 text-xs font-semibold text-text-secondary">
      {children}
    </span>
  );
}

const exInput =
  "rounded-lg border border-border-soft bg-surface px-2.5 py-2 text-sm text-text-primary outline-none focus:border-primary";
