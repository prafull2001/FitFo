"use client";

import { useCallback, useEffect, useState } from "react";
import { Dumbbell, Plus, Trash2 } from "lucide-react";

import {
  createProgram,
  fetchClientPrograms,
  updateProgram,
  type CoachProgram,
  type CohortClient,
  type ProgramWeek,
} from "@/lib/coachingApi";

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
  weeks: DraftWeek[];
}

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

function toDraft(p: CoachProgram | null): Draft {
  if (!p) {
    return {
      id: null,
      name: "",
      weeks: [{ label: "Week 1", workouts: [{ name: "Day 1", exercises: [emptyExercise()] }] }],
    };
  }
  return {
    id: p.id,
    name: p.name,
    weeks: (p.weeks ?? []).map((w, wi) => ({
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
    })),
  };
}

function emptyExercise(): DraftExercise {
  return { name: "", sets: "", reps: "", notes: "" };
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

export function ProgramsPanel({ clients }: { clients: CohortClient[] }) {
  const [clientId, setClientId] = useState<string>(clients[0]?.id ?? "");
  const [programs, setPrograms] = useState<CoachProgram[]>([]);
  const [draft, setDraft] = useState<Draft>(toDraft(null));
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async (cid: string) => {
    if (!cid) return;
    setLoading(true);
    setError(null);
    try {
      const { programs: rows } = await fetchClientPrograms(cid);
      setPrograms(rows);
      const active = rows.find((p) => p.status === "active") ?? rows[0] ?? null;
      setDraft(toDraft(active));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load programs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (clientId) void load(clientId);
  }, [clientId, load]);

  useEffect(() => {
    if (!success) return;
    const t = window.setTimeout(() => setSuccess(null), 3500);
    return () => window.clearTimeout(t);
  }, [success]);

  const mutate = (fn: (d: Draft) => void) => {
    setDraft((prev) => {
      const next: Draft = JSON.parse(JSON.stringify(prev));
      fn(next);
      return next;
    });
  };

  const save = async () => {
    if (!clientId || saving) return;
    if (!draft.name.trim()) {
      setError("Give the program a name.");
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const weeks = draftToWeeks(draft);
      const saved = draft.id
        ? await updateProgram(draft.id, { name: draft.name.trim(), weeks })
        : await createProgram({
            client_id: clientId,
            name: draft.name.trim(),
            weeks,
            status: "active",
          });
      setSuccess(draft.id ? "Program saved. Client sees the update." : "Program assigned.");
      await load(clientId);
      setDraft((d) => ({ ...d, id: saved.id }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save program.");
    } finally {
      setSaving(false);
    }
  };

  const startNew = () => {
    setDraft(toDraft(null));
    setSuccess(null);
    setError(null);
  };

  return (
    <div className="space-y-5">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border-soft bg-surface p-4">
        <label className="text-xs font-medium text-text-muted">
          Client
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className="ml-2 rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
          >
            {clients.length === 0 ? <option value="">No clients</option> : null}
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {clientLabel(c)}
              </option>
            ))}
          </select>
        </label>

        {programs.length > 0 ? (
          <span className="text-xs text-text-muted">
            {programs.length} program{programs.length > 1 ? "s" : ""} on file
          </span>
        ) : null}

        <div className="ml-auto flex gap-2">
          <button
            onClick={startNew}
            className="rounded-lg border border-border-soft px-3 py-2 text-sm font-medium text-text-secondary transition hover:text-text-primary"
          >
            New program
          </button>
          <button
            onClick={() => void save()}
            disabled={saving || !clientId}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-black transition hover:bg-primary-bright disabled:opacity-50"
          >
            {saving ? "Saving…" : draft.id ? "Save changes" : "Assign program"}
          </button>
        </div>
      </div>

      {error ? <p className="text-sm text-red-400">{error}</p> : null}
      {success ? <p className="text-sm text-primary-soft-text">{success}</p> : null}

      {loading ? (
        <p className="text-text-muted">Loading…</p>
      ) : (
        <div className="space-y-4">
          {/* Program name */}
          <div className="rounded-2xl border border-border-soft bg-surface p-5">
            <label className="block text-xs font-medium text-text-muted">
              Program name
              <input
                value={draft.name}
                onChange={(e) => mutate((d) => void (d.name = e.target.value))}
                placeholder="e.g. 8-Week Summer Cut"
                className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary"
              />
            </label>
            {draft.id ? (
              <p className="mt-2 text-xs text-text-muted">
                Editing the active program · changes are live for the client on save.
              </p>
            ) : (
              <p className="mt-2 text-xs text-text-muted">
                New plan · saving makes it the client&apos;s active program.
              </p>
            )}
          </div>

          {/* Weeks */}
          {draft.weeks.map((week, wi) => (
            <div key={wi} className="rounded-2xl border border-border-soft bg-surface p-5">
              <div className="flex items-center gap-2">
                <input
                  value={week.label}
                  onChange={(e) => mutate((d) => void (d.weeks[wi].label = e.target.value))}
                  className="flex-1 rounded-lg bg-transparent text-base font-bold text-text-primary outline-none"
                  style={{ fontFamily: "var(--font-display)" }}
                />
                <button
                  onClick={() => mutate((d) => void d.weeks.splice(wi, 1))}
                  className="rounded-md p-1.5 text-text-muted hover:text-red-400"
                  aria-label="Remove week"
                >
                  <Trash2 size={16} />
                </button>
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

                    {/* Exercises */}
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
                                  void (d.weeks[wi].workouts[di].exercises[ei].name =
                                    e.target.value),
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
                                  void (d.weeks[wi].workouts[di].exercises[ei].sets =
                                    e.target.value),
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
                                  void (d.weeks[wi].workouts[di].exercises[ei].reps =
                                    e.target.value),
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
                                  void (d.weeks[wi].workouts[di].exercises[ei].notes =
                                    e.target.value),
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
                          mutate((d) =>
                            void d.weeks[wi].workouts[di].exercises.push(emptyExercise()),
                          )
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
          ))}

          <button
            onClick={() =>
              mutate((d) =>
                void d.weeks.push({
                  label: `Week ${d.weeks.length + 1}`,
                  workouts: [{ name: "Day 1", exercises: [emptyExercise()] }],
                }),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft px-4 py-2.5 text-sm font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
          >
            <Plus size={15} /> Add week
          </button>
        </div>
      )}
    </div>
  );
}

const exInput =
  "rounded-lg border border-border-soft bg-surface px-2.5 py-2 text-sm text-text-primary outline-none focus:border-primary";
