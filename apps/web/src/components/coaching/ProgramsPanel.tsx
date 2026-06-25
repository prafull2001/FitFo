"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleCheck,
  LayoutTemplate,
  Megaphone,
  Plus,
  Search,
  Trash2,
  User,
  Users,
  Wand2,
  X,
} from "lucide-react";

import {
  assignTemplate,
  assignTemplateBulk,
  createProgram,
  fetchClientDeepDive,
  fetchClientPrograms,
  fetchTemplates,
  updateProgram,
  type BulkAssignResult,
  type ClientDeepDive,
  type CoachProgram,
  type CohortClient,
  type ProgramWeek,
} from "@/lib/coachingApi";
import { ExerciseCombobox } from "./ExerciseCombobox";

// ── Draft model ─────────────────────────────────────────────────────────
interface DraftExercise {
  name: string;
  sets: string;
  reps: string;
  notes: string;
  /** Set when the row is linked to a shared catalog exercise. */
  exerciseId?: string;
  /** Demo poster URL for the linked catalog exercise (preview thumbnail). */
  posterUrl?: string;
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

const emptyExercise = (): DraftExercise => ({ name: "", sets: "", reps: "", notes: "" });

const panelCard =
  "rounded-3xl border border-border-soft bg-surface p-7 sm:p-8";
const fieldInput =
  "rounded-[10px] border border-border-soft bg-bg px-3 py-2.5 text-sm text-text-primary outline-none transition focus:border-primary";
const primaryBtn =
  "inline-flex items-center gap-2 rounded-[14px] bg-primary px-6 py-3.5 text-[15px] font-bold text-black shadow-[0_8px_24px_rgba(255,90,20,0.25)] transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50";
const ghostBtn =
  "inline-flex items-center gap-2 rounded-[13px] border border-border-soft px-5 py-3 text-sm font-medium text-text-secondary transition hover:text-text-primary";

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

function clientInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function clientSubline(c: CohortClient): string {
  return [c.tier, c.status, c.email].filter(Boolean).join(" · ") || "On your roster";
}

function asList(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
  }
  if (typeof v === "string" && v.trim()) {
    return v
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function titleCase(s: string): string {
  return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

function templateMeta(t: CoachProgram): string {
  const weeks = t.weeks?.length ?? 0;
  const days = t.weeks?.[0]?.workouts?.length ?? 0;
  if (!weeks) return "Template";
  return `${weeks} week${weeks === 1 ? "" : "s"} · ${days} day${days === 1 ? "" : "s"}/wk`;
}

/** Global starter templates (coach_id null) are the seeded library everyone gets. */
function isStarter(t: CoachProgram): boolean {
  return !t.coach_id;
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
        exerciseId: e.exercise_id ?? undefined,
        posterUrl: e.poster_url ?? undefined,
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
          ...(e.exerciseId ? { exercise_id: e.exerciseId } : {}),
          ...(e.posterUrl ? { poster_url: e.posterUrl } : {}),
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

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function ProgramsPanel({ clients }: { clients: CohortClient[] }) {
  const [step, setStep] = useState<Step>("start");
  const [clientId, setClientId] = useState<string>(clients[0]?.id ?? "");
  const [weeksCount, setWeeksCount] = useState(4);
  const [daysPerWeek, setDaysPerWeek] = useState(3);

  const [existingActive, setExistingActive] = useState<CoachProgram | null>(null);
  const [clientDive, setClientDive] = useState<ClientDeepDive | null>(null);
  const [diveLoading, setDiveLoading] = useState(false);
  const diveCache = useRef<Map<string, ClientDeepDive>>(new Map());
  const [draft, setDraft] = useState<Draft>({ id: null, name: "", description: "", weeks: [] });
  const [activeWeek, setActiveWeek] = useState(0);
  const [templates, setTemplates] = useState<CoachProgram[]>([]);

  // "client" = one client's plan; "community" = broadcast to the whole roster.
  const [target, setTarget] = useState<"client" | "community">("client");
  const [bulkResult, setBulkResult] = useState<BulkAssignResult | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const communitySize = clients.length;

  // Templates (global starter library + the coach's own) power the template-led path.
  useEffect(() => {
    let cancelled = false;
    fetchTemplates()
      .then((r) => {
        if (!cancelled) setTemplates(r.templates);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!clientId) {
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
  }, [clientId]);

  // Pull the selected client's linked FitFo data (goals, intake, training
  // history) so the coach builds informed. Cached per client for snappy switching.
  useEffect(() => {
    if (!clientId) {
      setClientDive(null);
      return;
    }
    const cached = diveCache.current.get(clientId);
    if (cached) {
      setClientDive(cached);
      return;
    }
    let cancelled = false;
    setDiveLoading(true);
    setClientDive(null);
    fetchClientDeepDive(clientId)
      .then((d) => {
        if (cancelled) return;
        diveCache.current.set(clientId, d);
        setClientDive(d);
      })
      .catch(() => {
        if (!cancelled) setClientDive(null);
      })
      .finally(() => {
        if (!cancelled) setDiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const mutate = (fn: (d: Draft) => void) => {
    setDraft((prev) => {
      const next: Draft = JSON.parse(JSON.stringify(prev));
      fn(next);
      return next;
    });
  };

  const beginBuild = () => {
    setError(null);
    if (target === "client" && !clientId) {
      setError("Pick a client to build their plan.");
      return;
    }
    setDraft({
      id: null,
      name: "",
      description: "",
      weeks: scaffold(weeksCount, daysPerWeek),
    });
    setActiveWeek(0);
    setStep("build");
  };

  // Template-led, one tap: clone a starter into the client's active program.
  const assignStarter = async (template: CoachProgram) => {
    if (saving) return;
    if (!clientId) {
      setError("Pick a client first.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await assignTemplate({ template_id: template.id, client_id: clientId });
      setDraft({
        id: created.id,
        name: created.name,
        description: created.description ?? "",
        weeks: programToWeeks(created),
      });
      try {
        const r = await fetchClientPrograms(clientId);
        setExistingActive(r.programs.find((p) => p.status === "active") ?? null);
      } catch {
        // Non-blocking.
      }
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to send program.");
    } finally {
      setSaving(false);
    }
  };

  // Community broadcast, one tap: send a template as-is to the whole roster.
  const broadcastStarter = async (template: CoachProgram) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await assignTemplateBulk({ template_id: template.id });
      setBulkResult(res);
      setDraft({ id: null, name: template.name, description: template.description ?? "", weeks: [] });
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to send program.");
    } finally {
      setSaving(false);
    }
  };

  // Template-led, then tweak: load the starter into the editor as a fresh draft.
  // Works for both targets — publish() decides client vs. community broadcast.
  const customizeStarter = (template: CoachProgram) => {
    setError(null);
    if (target === "client" && !clientId) {
      setError("Pick a client first.");
      return;
    }
    setDraft({
      id: null,
      name: template.name,
      description: template.description ?? "",
      weeks: programToWeeks(template),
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

  const viewPrograms = async () => {
    if (clientId) {
      try {
        const r = await fetchClientPrograms(clientId);
        setExistingActive(r.programs.find((p) => p.status === "active") ?? null);
      } catch {
        // Non-blocking.
      }
    }
    setDraft({ id: null, name: "", description: "", weeks: [] });
    setStep("start");
    setError(null);
  };

  const publish = async () => {
    if (saving) return;
    if (!draft.name.trim()) {
      setError("Give the program a name.");
      setStep("build");
      return;
    }

    // Community broadcast: send the edited plan to the whole roster at once.
    if (target === "community") {
      setSaving(true);
      setError(null);
      try {
        const res = await assignTemplateBulk({
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks: draftToWeeks(draft),
        });
        setBulkResult(res);
        setStep("done");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to send programs.");
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!clientId) {
      setError("Pick a client first.");
      setStep("start");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const weeks = draftToWeeks(draft);
      let created: CoachProgram;
      if (draft.id) {
        created = await updateProgram(draft.id, {
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
        });
      } else {
        created = await createProgram({
          client_id: clientId,
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
          status: "active",
        });
      }

      try {
        const r = await fetchClientPrograms(clientId);
        setExistingActive(r.programs.find((p) => p.status === "active") ?? null);
      } catch {
        // Non-blocking.
      }
      setDraft((d) => ({ ...d, id: created.id }));
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to publish.");
    } finally {
      setSaving(false);
    }
  };

  const resetFlow = () => {
    setDraft({ id: null, name: "", description: "", weeks: [] });
    setBulkResult(null);
    setStep("start");
    setError(null);
  };

  const totals = useMemo(() => countTotals(draft), [draft]);
  const targetLabel =
    target === "community"
      ? "your community"
      : clientLabel(clients.find((c) => c.id === clientId) ?? {});
  const editingExisting = Boolean(draft.id && step === "build");

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      {step !== "done" ? <Stepper step={step} /> : null}

      {error ? (
        <div className="flex items-center gap-3 rounded-[14px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <span className="shrink-0 text-red-400">!</span>
          {error}
        </div>
      ) : null}

      {step === "start" ? (
        <StartStep
          clients={clients}
          clientId={clientId}
          setClientId={setClientId}
          weeksCount={weeksCount}
          setWeeksCount={setWeeksCount}
          daysPerWeek={daysPerWeek}
          setDaysPerWeek={setDaysPerWeek}
          existingActive={existingActive}
          clientDive={clientDive}
          diveLoading={diveLoading}
          templates={templates}
          saving={saving}
          target={target}
          setTarget={setTarget}
          communitySize={communitySize}
          onEditExisting={editExisting}
          onBegin={beginBuild}
          onAssignStarter={(t) => void assignStarter(t)}
          onBroadcastStarter={(t) => void broadcastStarter(t)}
          onCustomizeStarter={customizeStarter}
        />
      ) : step === "build" ? (
        <BuildStep
          draft={draft}
          activeWeek={activeWeek}
          setActiveWeek={setActiveWeek}
          mutate={mutate}
          targetLabel={targetLabel}
          editingExisting={editingExisting}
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
          saving={saving}
          publishLabel={target === "community" ? `Send to all ${communitySize}` : "Publish & assign"}
          onBack={() => setStep("build")}
          onPublish={() => void publish()}
        />
      ) : (
        <DoneStep
          target={target}
          targetLabel={targetLabel}
          name={draft.name}
          bulkResult={bulkResult}
          onAnother={resetFlow}
          onEdit={() => setStep("build")}
          onViewPrograms={() => void viewPrograms()}
        />
      )}
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  const steps: { key: Step; label: string }[] = [
    { key: "start", label: "Start" },
    { key: "build", label: "Build" },
    { key: "review", label: "Review" },
  ];
  const order: Step[] = ["start", "build", "review", "done"];
  const idx = order.indexOf(step);

  return (
    <div className="mb-8 flex items-center justify-center gap-3 sm:mb-10 sm:gap-4">
      {steps.map((s, i) => {
        const sIdx = order.indexOf(s.key);
        const done = idx > sIdx;
        const active = step === s.key;
        return (
          <div key={s.key} className="flex items-center gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={`flex h-[26px] w-[26px] items-center justify-center rounded-full text-[13px] font-bold ${
                  active
                    ? "bg-primary text-black"
                    : done
                      ? "border border-primary/30 bg-primary/15 text-primary-bright"
                      : "border border-border-soft bg-surface-muted text-text-muted"
                }`}
              >
                {done ? <Check size={13} strokeWidth={2.5} /> : i + 1}
              </span>
              <span
                className={`text-[14.5px] ${
                  active ? "font-bold text-text-primary" : done ? "font-medium text-text-secondary" : "font-medium text-text-muted"
                }`}
              >
                {s.label}
              </span>
            </div>
            {i < steps.length - 1 ? (
              <span className="text-lg text-text-muted/50">·</span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

type Approach = "" | "custom" | "template";

function StartStep(props: {
  clients: CohortClient[];
  clientId: string;
  setClientId: (id: string) => void;
  weeksCount: number;
  setWeeksCount: (n: number) => void;
  daysPerWeek: number;
  setDaysPerWeek: (n: number) => void;
  existingActive: CoachProgram | null;
  clientDive: ClientDeepDive | null;
  diveLoading: boolean;
  templates: CoachProgram[];
  saving: boolean;
  target: "client" | "community";
  setTarget: (t: "client" | "community") => void;
  communitySize: number;
  onEditExisting: () => void;
  onBegin: () => void;
  onAssignStarter: (t: CoachProgram) => void;
  onBroadcastStarter: (t: CoachProgram) => void;
  onCustomizeStarter: (t: CoachProgram) => void;
}) {
  const {
    clients,
    clientId,
    setClientId,
    weeksCount,
    setWeeksCount,
    daysPerWeek,
    setDaysPerWeek,
    existingActive,
    clientDive,
    diveLoading,
    templates,
    saving,
    target,
    setTarget,
    communitySize,
    onEditExisting,
    onBegin,
    onAssignStarter,
    onBroadcastStarter,
    onCustomizeStarter,
  } = props;

  const [approach, setApproach] = useState<Approach>("");
  const isCommunity = target === "community";
  const [clientQuery, setClientQuery] = useState("");
  const noClients = clients.length === 0;
  const filteredClients = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) =>
      `${clientLabel(c)} ${c.email ?? ""} ${c.tier ?? ""}`.toLowerCase().includes(q),
    );
  }, [clients, clientQuery]);

  const selectedClient = clients.find((c) => c.id === clientId) ?? null;
  // Client mode needs a chosen client; community mode targets the whole roster.
  const showBuildOptions = isCommunity ? communitySize > 0 : Boolean(clientId);
  const clientName = selectedClient ? clientLabel(selectedClient) : "your client";
  // One-tap send action flips with the target.
  const sendHandler = isCommunity ? onBroadcastStarter : onAssignStarter;
  const sendLabel = isCommunity ? `Send to all ${communitySize}` : "Send";

  const changeApproach = (
    <button
      type="button"
      onClick={() => setApproach("")}
      className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-text-muted transition hover:text-text-primary"
    >
      <ArrowLeft size={14} /> Change approach
    </button>
  );

  // Step 2: how do they want to build it? Custom when they know, template when they don't.
  const approachChooser = (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
      <ApproachCard
        icon={<Wand2 size={20} strokeWidth={1.8} />}
        title={isCommunity ? "Build & broadcast" : "Personalized protocol"}
        subtitle={
          isCommunity
            ? "Build one plan from scratch and send it to everyone."
            : `Build ${clientName}'s plan from scratch around their data.`
        }
        onClick={() => setApproach("custom")}
      />
      <ApproachCard
        icon={<LayoutTemplate size={20} strokeWidth={1.8} />}
        title="Starter template"
        subtitle={
          isCommunity
            ? "Pick a ready-made plan and send it to everyone."
            : "Pick a ready-made plan. Send as-is or tweak it first."
        }
        onClick={() => setApproach("template")}
      />
    </div>
  );

  const customSection = (
    <div className={panelCard}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3
            className="text-lg font-semibold tracking-[-0.2px] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Plan length
          </h3>
          <p className="mt-1 text-[13.5px] text-text-muted">
            {isCommunity
              ? `Set the shape of the plan. You'll edit it, then send it to all ${communitySize}.`
              : `Set the shape of ${clientName}'s plan. You'll edit every week and day next.`}
          </p>
        </div>
        {changeApproach}
      </div>

      <div className="mt-6 flex flex-wrap items-end gap-5">
        <NumberStepper label="Weeks" max={24} min={1} onChange={setWeeksCount} value={weeksCount} />
        <NumberStepper
          label="Days / week"
          max={7}
          min={1}
          onChange={setDaysPerWeek}
          value={daysPerWeek}
        />
        <p className="min-w-[160px] flex-1 text-[13px] leading-relaxed text-text-muted">
          We&apos;ll scaffold{" "}
          <span className="font-semibold text-text-secondary">
            {weeksCount} week{weeksCount === 1 ? "" : "s"} × {daysPerWeek} day
            {daysPerWeek === 1 ? "" : "s"}
          </span>
          . Edit everything next.
        </p>
      </div>

      <div className="mt-6 flex justify-end">
        <button type="button" onClick={onBegin} className={primaryBtn}>
          Start building
          <ArrowRight size={18} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );

  const templateSection = (
    <div className={panelCard}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3
            className="text-lg font-semibold tracking-[-0.2px] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Starter templates
          </h3>
          <p className="mt-1 text-[13.5px] text-text-muted">
            {isCommunity
              ? `Send one to all ${communitySize}, or customize it first.`
              : `Send one straight to ${clientName}, or customize it first.`}
          </p>
        </div>
        {changeApproach}
      </div>

      {templates.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed border-border-soft px-5 py-6 text-center text-[13.5px] text-text-muted">
          No templates yet. Use a personalized protocol instead.
        </p>
      ) : (
        <div className="mt-4 flex flex-col gap-2.5">
          {templates.map((t) => (
            <div
              key={t.id}
              className="flex flex-wrap items-center gap-3 rounded-[14px] border border-border-soft bg-bg px-3.5 py-3"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-surface-muted text-text-muted">
                <LayoutTemplate size={17} strokeWidth={1.7} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-[14.5px] font-semibold text-text-primary">
                    {t.name}
                  </span>
                  {isStarter(t) ? (
                    <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-primary-bright">
                      Starter
                    </span>
                  ) : null}
                </span>
                <span className="block truncate text-[12.5px] text-text-muted">
                  {templateMeta(t)}
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => onCustomizeStarter(t)}
                  disabled={saving}
                  className="rounded-[10px] border border-border-soft px-3 py-1.5 text-[13px] font-semibold text-text-secondary transition hover:text-text-primary disabled:opacity-50"
                >
                  Customize
                </button>
                <button
                  type="button"
                  onClick={() => sendHandler(t)}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-[10px] bg-primary px-3.5 py-1.5 text-[13px] font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? "Sending…" : sendLabel}
                  {!saving ? <ArrowRight size={15} strokeWidth={2.4} /> : null}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <TargetToggle
        target={target}
        communitySize={communitySize}
        onChange={(t) => {
          setTarget(t);
          setApproach("");
        }}
      />

      {/* Lead with the audience: pick who this is for, then how to build it. */}
      <div>
        <h2
          className="text-[26px] font-semibold tracking-[-0.4px] text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {isCommunity ? "Send to your community" : "Who's it for?"}
        </h2>
        <p className="mt-1 text-sm text-text-muted">
          {isCommunity
            ? `One plan goes live for all ${communitySize} client${communitySize === 1 ? "" : "s"} on your roster.`
            : "Pick a client, then build their plan around their FitFo data."}
        </p>
      </div>

      {isCommunity ? (
        communitySize === 0 ? (
          <div className={panelCard}>
            <div className="rounded-[18px] border border-dashed border-border-soft px-6 py-8 text-center">
              <div className="mx-auto mb-3.5 flex h-11 w-11 items-center justify-center rounded-[14px] bg-surface-muted text-text-muted">
                <Users size={22} strokeWidth={1.6} />
              </div>
              <p
                className="text-[17px] font-semibold text-text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                No clients yet
              </p>
              <p className="mt-1 text-sm text-text-muted">
                Add clients to your roster to broadcast a program to them.
              </p>
            </div>
          </div>
        ) : (
          <div className={panelCard}>
            <div className="flex items-center gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-primary/15 text-primary-bright">
                <Megaphone size={20} strokeWidth={1.8} />
              </span>
              <div>
                <p className="text-[15.5px] font-semibold text-text-primary">
                  {communitySize} active client{communitySize === 1 ? "" : "s"}
                </p>
                <p className="text-[13px] text-text-muted">
                  Whatever you send replaces each client&apos;s current active program.
                </p>
              </div>
            </div>
          </div>
        )
      ) : noClients ? (
        <div className={panelCard}>
          <div className="rounded-[18px] border border-dashed border-border-soft px-6 py-8 text-center">
            <div className="mx-auto mb-3.5 flex h-11 w-11 items-center justify-center rounded-[14px] bg-surface-muted text-text-muted">
              <Users size={22} strokeWidth={1.6} />
            </div>
            <p
              className="text-[17px] font-semibold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              No clients yet
            </p>
            <p className="mt-1 text-sm text-text-muted">
              Add a client to your roster to start building their plan.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className={panelCard}>
            <div className="flex items-baseline justify-between gap-3">
              <h3
                className="text-lg font-semibold tracking-[-0.2px] text-text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Your clients
              </h3>
              <span className="text-[13px] text-text-muted">
                {clients.length} client{clients.length === 1 ? "" : "s"}
              </span>
            </div>

            <div className="relative mt-4">
              <Search
                size={17}
                className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-text-muted"
              />
              <input
                value={clientQuery}
                onChange={(e) => setClientQuery(e.target.value)}
                placeholder="Search clients…"
                className="w-full rounded-[13px] border border-border-soft bg-bg py-3 pl-11 pr-4 text-[14.5px] text-text-primary outline-none transition focus:border-primary"
              />
            </div>

            <div className="mt-3 flex max-h-[300px] flex-col gap-2 overflow-y-auto pr-0.5">
              {filteredClients.map((c) => {
                const selected = c.id === clientId;
                const name = clientLabel(c);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setClientId(c.id)}
                    className={`flex items-center gap-3 rounded-[14px] border px-3.5 py-3 text-left transition ${
                      selected
                        ? "border-primary/50 bg-primary/10"
                        : "border-border-soft bg-bg hover:border-primary/25"
                    }`}
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-[13px] font-bold ${
                        selected
                          ? "bg-primary/20 text-primary-bright"
                          : "bg-surface-muted text-text-secondary"
                      }`}
                    >
                      {clientInitials(name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-semibold text-text-primary">
                        {name}
                      </span>
                      <span className="block truncate text-[12.5px] text-text-muted">
                        {clientSubline(c)}
                      </span>
                    </span>
                    {selected ? (
                      <CircleCheck size={20} className="shrink-0 text-primary" />
                    ) : null}
                  </button>
                );
              })}
              {filteredClients.length === 0 ? (
                <p className="py-4 text-center text-[13.5px] text-text-muted">
                  No clients match &ldquo;{clientQuery}&rdquo;.
                </p>
              ) : null}
            </div>
          </div>

          {selectedClient ? (
            <ClientContextCard
              client={selectedClient}
              dive={clientDive}
              loading={diveLoading}
              existingActive={existingActive}
              onEditExisting={onEditExisting}
            />
          ) : null}
        </>
      )}

      {showBuildOptions ? (
        <div className="pb-2">
          {approach === "" ? approachChooser : approach === "custom" ? customSection : templateSection}
        </div>
      ) : null}
    </div>
  );
}

function TargetToggle(props: {
  target: "client" | "community";
  communitySize: number;
  onChange: (t: "client" | "community") => void;
}) {
  const { target, communitySize, onChange } = props;
  const opts: { key: "client" | "community"; label: string; icon: ReactNode }[] = [
    { key: "client", label: "One client", icon: <User size={15} strokeWidth={2} /> },
    {
      key: "community",
      label: `Whole community${communitySize ? ` (${communitySize})` : ""}`,
      icon: <Megaphone size={15} strokeWidth={2} />,
    },
  ];
  return (
    <div className="inline-flex self-start rounded-[14px] border border-border-soft bg-surface p-1">
      {opts.map((o) => {
        const active = target === o.key;
        return (
          <button
            key={o.key}
            type="button"
            onClick={() => onChange(o.key)}
            className={`inline-flex items-center gap-2 rounded-[10px] px-4 py-2 text-[13.5px] font-semibold transition ${
              active ? "bg-primary text-black" : "text-text-secondary hover:text-text-primary"
            }`}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function ApproachCard(props: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="group flex flex-col gap-3 rounded-3xl border border-border-soft bg-surface p-6 text-left transition hover:border-primary/40 hover:bg-primary/4"
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-surface-muted text-text-secondary transition group-hover:bg-primary/15 group-hover:text-primary-bright">
        {props.icon}
      </span>
      <span>
        <span
          className="flex items-center gap-1.5 text-[17px] font-semibold text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {props.title}
          <ArrowRight
            size={17}
            strokeWidth={2.2}
            className="text-text-muted transition group-hover:translate-x-0.5 group-hover:text-primary-bright"
          />
        </span>
        <span className="mt-1 block text-[13.5px] leading-relaxed text-text-muted">
          {props.subtitle}
        </span>
      </span>
    </button>
  );
}

function ClientContextCard(props: {
  client: CohortClient;
  dive: ClientDeepDive | null;
  loading: boolean;
  existingActive: CoachProgram | null;
  onEditExisting: () => void;
}) {
  const { client, dive, loading, existingActive, onEditExisting } = props;
  const name = clientLabel(client);
  const onboarding = dive?.mobile?.onboarding ?? null;
  const linked = Boolean(dive?.mobile);

  const goals = asList(onboarding?.goals);
  const experience = onboarding?.experience_level
    ? titleCase(String(onboarding.experience_level))
    : null;
  const split = onboarding?.training_split ? titleCase(String(onboarding.training_split)) : null;
  const days = typeof onboarding?.days_per_week === "number" ? onboarding.days_per_week : null;
  const age = typeof onboarding?.age === "number" ? onboarding.age : null;
  const sex = onboarding?.sex ? titleCase(String(onboarding.sex)) : null;
  const latestWeight =
    dive?.mobile?.body_weight?.find((b) => b.weight_lbs != null)?.weight_lbs ??
    (typeof onboarding?.weight_lbs === "number" ? onboarding.weight_lbs : null);
  const adherence = client.adherence?.workout_adherence_pct;
  const meta = [
    split ? `${split} split` : null,
    [sex, age ? `${age}y` : null].filter(Boolean).join(", ") || null,
    latestWeight != null ? `${Math.round(latestWeight)} lb` : null,
  ].filter(Boolean) as string[];

  return (
    <div className={panelCard}>
      <div className="flex items-baseline justify-between gap-3">
        <h3
          className="text-lg font-semibold tracking-[-0.2px] text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {name}&apos;s profile
        </h3>
        <span className="text-[12.5px] text-text-muted">
          {loading ? "Loading…" : linked ? "From their FitFo app" : "Not linked"}
        </span>
      </div>

      {loading ? (
        <p className="mt-4 text-sm text-text-muted">Pulling {name}&apos;s training data…</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Stat label="This week" value={`${client.workouts_this_week} done`} />
            <Stat
              label="Adherence"
              value={adherence == null ? "—" : `${Math.round(adherence)}%`}
            />
            <Stat label="Trains" value={days ? `${days}×/wk` : "—"} />
            <Stat label="Level" value={experience ?? "—"} />
          </div>

          {goals.length ? (
            <div className="mt-4">
              <p className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-text-muted">
                Goals
              </p>
              <div className="flex flex-wrap gap-2">
                {goals.map((g) => (
                  <span
                    key={g}
                    className="rounded-full border border-border-soft bg-surface-muted px-3 py-1 text-[12.5px] text-text-secondary"
                  >
                    {titleCase(g)}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {meta.length ? (
            <p className="mt-3 text-[13px] text-text-secondary">{meta.join(" · ")}</p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-border-soft bg-bg px-4 py-3">
            {existingActive ? (
              <>
                <span className="text-[13.5px] text-text-secondary">
                  Current program:{" "}
                  <span className="font-semibold text-text-primary">{existingActive.name}</span>.
                  Building will replace it.
                </span>
                <button
                  type="button"
                  onClick={onEditExisting}
                  className="ml-auto rounded-[10px] border border-primary/40 px-3 py-1.5 text-[13px] font-semibold text-primary-bright transition hover:bg-primary/10"
                >
                  Edit current
                </button>
              </>
            ) : (
              <span className="text-[13.5px] text-text-muted">No active program yet.</span>
            )}
          </div>

          {!linked ? (
            <p className="mt-3 text-[12.5px] text-text-muted">
              {name} hasn&apos;t linked their FitFo app account, so goals and training history
              aren&apos;t available yet.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[12px] border border-border-soft bg-bg px-3 py-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-0.5 truncate text-[15px] font-semibold text-text-primary">{value}</p>
    </div>
  );
}

function BuildStep(props: {
  draft: Draft;
  activeWeek: number;
  setActiveWeek: (n: number) => void;
  mutate: (fn: (d: Draft) => void) => void;
  targetLabel: string;
  editingExisting: boolean;
  onBack: () => void;
  onReview: () => void;
}) {
  const {
    draft,
    activeWeek,
    setActiveWeek,
    mutate,
    targetLabel,
    editingExisting,
    onBack,
    onReview,
  } = props;
  const wi = Math.min(activeWeek, Math.max(0, draft.weeks.length - 1));
  const week = draft.weeks[wi];

  return (
    <div className="space-y-5">
      {editingExisting ? (
        <div className="flex items-center gap-3 rounded-[14px] border border-primary/25 bg-primary/10 px-4 py-3 text-[13.5px] text-text-secondary">
          <span className="text-primary-bright">✎</span>
          Editing{" "}
          <span className="font-semibold text-text-primary">{targetLabel}</span>
          {"'s active program. Changes go live when you publish."}
        </div>
      ) : null}

      <div>
        <input
          value={draft.name}
          onChange={(e) => mutate((d) => void (d.name = e.target.value))}
          placeholder="Untitled program"
          className="w-full border-none bg-transparent text-[32px] font-semibold tracking-[-0.6px] text-text-primary outline-none placeholder:text-text-muted/60"
          style={{ fontFamily: "var(--font-display)" }}
        />
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {draft.weeks.map((w, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setActiveWeek(i)}
            className={`shrink-0 rounded-[11px] px-4 py-2 text-[13.5px] font-semibold transition ${
              i === wi
                ? "bg-primary text-black"
                : "border border-border-soft bg-surface-muted text-text-muted hover:text-text-primary"
            }`}
          >
            {w.label || `Week ${i + 1}`}
          </button>
        ))}
        <button
          type="button"
          onClick={() =>
            mutate((d) => {
              d.weeks.push({
                label: `Week ${d.weeks.length + 1}`,
                workouts: [{ name: "Day 1", exercises: [emptyExercise()] }],
              });
            })
          }
          className="inline-flex shrink-0 items-center gap-1.5 rounded-[11px] border border-dashed border-border-soft px-3.5 py-2 text-[13.5px] font-medium text-text-muted transition hover:text-text-primary"
        >
          <Plus size={14} /> Add week
        </button>
      </div>

      {week ? (
        <>
          <div className="flex items-center justify-between">
            <h3
              className="text-[19px] font-semibold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {week.label || `Week ${wi + 1}`}
            </h3>
            {draft.weeks.length > 1 ? (
              <button
                type="button"
                onClick={() =>
                  mutate((d) => {
                    d.weeks.splice(wi, 1);
                  })
                }
                className="inline-flex items-center gap-1.5 text-[13px] text-text-muted transition hover:text-red-400"
              >
                <Trash2 size={14} /> Remove week
              </button>
            ) : null}
          </div>

          <div className="flex flex-col gap-4">
            {week.workouts.map((day, di) => (
              <div
                key={di}
                className="overflow-hidden rounded-[20px] border border-border-soft bg-surface"
              >
                <div className="flex items-center gap-3 border-b border-border-soft/60 px-5 py-4">
                  <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-primary/15 text-[13px] font-bold text-primary-bright">
                    {di + 1}
                  </span>
                  <input
                    value={day.name}
                    onChange={(e) =>
                      mutate((d) => void (d.weeks[wi].workouts[di].name = e.target.value))
                    }
                    placeholder="Day name (e.g. Lower body)"
                    className="min-w-0 flex-1 border-none bg-transparent text-base font-semibold text-text-primary outline-none"
                  />
                  <span className="shrink-0 text-[12.5px] text-text-muted">
                    {day.exercises.length} exercise{day.exercises.length === 1 ? "" : "s"}
                  </span>
                  {week.workouts.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => mutate((d) => void d.weeks[wi].workouts.splice(di, 1))}
                      className="text-text-muted transition hover:text-red-400"
                      aria-label="Remove day"
                    >
                      <Trash2 size={16} />
                    </button>
                  ) : null}
                </div>

                <div className="px-5 py-4">
                  <div className="mb-2 hidden gap-2.5 px-0.5 text-[11.5px] font-semibold uppercase tracking-wide text-text-muted sm:grid sm:grid-cols-[minmax(0,1fr)_66px_66px_minmax(0,1.3fr)_30px]">
                    <span>Exercise</span>
                    <span>Sets</span>
                    <span>Reps</span>
                    <span>Notes</span>
                    <span />
                  </div>
                  <div className="flex flex-col gap-2">
                    {day.exercises.map((ex, ei) => (
                      <div
                        key={ei}
                        className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_66px_66px_minmax(0,1.3fr)_30px] sm:items-center"
                      >
                        <ExerciseCombobox
                          value={ex.name}
                          posterUrl={ex.posterUrl}
                          className={fieldInput}
                          onChangeText={(name) =>
                            mutate((d) => {
                              const target = d.weeks[wi].workouts[di].exercises[ei];
                              target.name = name;
                              target.exerciseId = undefined;
                              target.posterUrl = undefined;
                            })
                          }
                          onSelectExercise={(found) =>
                            mutate((d) => {
                              const target = d.weeks[wi].workouts[di].exercises[ei];
                              target.name = found.name;
                              target.exerciseId = found.id;
                              target.posterUrl = found.poster_url ?? undefined;
                              if (!target.sets.trim()) target.sets = String(found.default_sets);
                              if (!target.reps.trim()) target.reps = String(found.default_reps);
                            })
                          }
                        />
                        <input
                          value={ex.sets}
                          onChange={(e) =>
                            mutate(
                              (d) =>
                                void (d.weeks[wi].workouts[di].exercises[ei].sets = e.target.value),
                            )
                          }
                          placeholder="3"
                          className={`${fieldInput} text-center`}
                        />
                        <input
                          value={ex.reps}
                          onChange={(e) =>
                            mutate(
                              (d) =>
                                void (d.weeks[wi].workouts[di].exercises[ei].reps = e.target.value),
                            )
                          }
                          placeholder="8-10"
                          className={`${fieldInput} text-center`}
                        />
                        <input
                          value={ex.notes}
                          onChange={(e) =>
                            mutate(
                              (d) =>
                                void (d.weeks[wi].workouts[di].exercises[ei].notes = e.target.value),
                            )
                          }
                          placeholder="Tempo, RPE, cues…"
                          className={`${fieldInput} text-text-secondary`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            mutate((d) => void d.weeks[wi].workouts[di].exercises.splice(ei, 1))
                          }
                          className="flex items-center justify-center text-text-muted transition hover:text-red-400"
                          aria-label="Remove exercise"
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      mutate((d) => void d.weeks[wi].workouts[di].exercises.push(emptyExercise()))
                    }
                    className="mt-3 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-primary-bright transition hover:text-primary"
                  >
                    <Plus size={15} /> Add exercise
                  </button>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={() =>
                mutate((d) =>
                  void d.weeks[wi].workouts.push({
                    name: `Day ${week.workouts.length + 1}`,
                    exercises: [emptyExercise()],
                  }),
                )
              }
              className="flex items-center justify-center gap-2 rounded-[18px] border border-dashed border-border-soft py-4 text-[14.5px] font-medium text-text-muted transition hover:border-primary/30 hover:text-text-primary"
            >
              <Plus size={17} /> Add day to {week.label || `Week ${wi + 1}`}
            </button>
          </div>
        </>
      ) : null}

      <div className="flex items-center justify-between gap-3 pt-2">
        <button type="button" onClick={onBack} className={ghostBtn}>
          <ArrowLeft size={16} /> Back
        </button>
        <button type="button" onClick={onReview} className={primaryBtn}>
          Review <ArrowRight size={18} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}

function ReviewStep(props: {
  draft: Draft;
  totals: { weeks: number; workouts: number; exercises: number };
  saving: boolean;
  publishLabel: string;
  onBack: () => void;
  onPublish: () => void;
}) {
  const { draft, totals, saving, publishLabel, onBack, onPublish } = props;

  return (
    <div className="space-y-6">
      <div>
        <h2
          className="text-[30px] font-semibold tracking-[-0.5px] text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {draft.name || "Untitled program"}
        </h2>
        <div className="mt-4 flex flex-wrap gap-2.5">
          <SummaryChip>
            <b className="text-text-primary">{totals.weeks}</b> weeks
          </SummaryChip>
          <SummaryChip>
            <b className="text-text-primary">{totals.workouts}</b> workouts
          </SummaryChip>
          <SummaryChip>
            <b className="text-text-primary">{totals.exercises}</b> exercises
          </SummaryChip>
        </div>
      </div>

      <div className="flex flex-col gap-5">
        {draft.weeks.map((w, wi) => (
          <div key={wi}>
            <h3
              className="mb-3 text-base font-semibold tracking-wide text-primary-bright"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {w.label || `Week ${wi + 1}`}
            </h3>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[repeat(auto-fill,minmax(260px,1fr))]">
              {w.workouts.map((day, di) => {
                const exercises = day.exercises.filter((e) => e.name.trim());
                return (
                  <div
                    key={di}
                    className="rounded-[18px] border border-border-soft bg-surface px-5 py-4"
                  >
                    <p className="text-[15.5px] font-semibold text-text-primary">{day.name}</p>
                    <div className="mt-3 flex flex-col gap-2.5">
                      {exercises.length === 0 ? (
                        <p className="text-[13px] italic text-text-muted">No exercises yet</p>
                      ) : (
                        exercises.map((e, ei) => (
                          <div key={ei} className="flex items-baseline gap-2.5">
                            <div className="min-w-0 flex-1 text-sm text-text-secondary">
                              {e.name}
                              {e.notes.trim() ? (
                                <span className="mt-0.5 block text-[12.5px] text-text-muted">
                                  {e.notes}
                                </span>
                              ) : null}
                            </div>
                            <div className="shrink-0 text-[13px] tabular-nums text-text-muted">
                              {(e.sets || "?") + " x " + (e.reps || "?")}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 pt-2">
        <button type="button" onClick={onBack} className={ghostBtn}>
          <ArrowLeft size={16} /> Back
        </button>
        <button type="button" onClick={onPublish} disabled={saving} className={primaryBtn}>
          {saving ? "Publishing…" : publishLabel}
          {!saving ? <ArrowRight size={18} strokeWidth={2.2} /> : null}
        </button>
      </div>
    </div>
  );
}

function DoneStep(props: {
  target: "client" | "community";
  targetLabel: string;
  name: string;
  bulkResult: BulkAssignResult | null;
  onAnother: () => void;
  onEdit: () => void;
  onViewPrograms: () => void;
}) {
  const { target, targetLabel, name, bulkResult, onAnother, onEdit, onViewPrograms } = props;
  const isCommunity = target === "community";
  const sentCount = bulkResult?.assigned_count ?? 0;
  const failedCount = bulkResult?.failed_count ?? 0;

  return (
    <div className="flex min-h-[56vh] flex-col items-center justify-center px-4 py-10 text-center">
      <div className="mb-6 flex h-[78px] w-[78px] items-center justify-center rounded-[24px] border border-primary/30 bg-primary/15 text-primary">
        <Check size={38} strokeWidth={2.2} />
      </div>
      <h2
        className="max-w-lg text-[30px] font-semibold tracking-[-0.5px] text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {isCommunity
          ? `“${name}” sent to ${sentCount} client${sentCount === 1 ? "" : "s"}.`
          : `“${name}” is now ${targetLabel}'s active program.`}
      </h2>
      <p className="mt-2.5 max-w-md text-[15px] leading-relaxed text-text-secondary">
        {isCommunity
          ? `It's live in their apps now and replaced each one's previous active program.${
              failedCount ? ` ${failedCount} couldn't be sent — try again.` : ""
            }`
          : `${targetLabel} can see it in their app now. It replaced any previously active program.`}
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {isCommunity ? (
          <button type="button" onClick={onAnother} className={primaryBtn}>
            <Plus size={17} /> Send another
          </button>
        ) : (
          <>
            <button type="button" onClick={onViewPrograms} className={primaryBtn}>
              View programs
              <ArrowRight size={18} strokeWidth={2.2} />
            </button>
            <button type="button" onClick={onAnother} className={ghostBtn}>
              <Plus size={17} /> Make another
            </button>
            <button type="button" onClick={onEdit} className={ghostBtn}>
              Keep editing
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function NumberStepper(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <div>
      <div className="mb-2 text-[12.5px] font-medium text-text-secondary">{props.label}</div>
      <div className="flex w-32 items-center overflow-hidden rounded-[13px] border border-border-soft bg-bg">
        <button
          type="button"
          onClick={() => props.onChange(clampNum(props.value - 1, props.min, props.max))}
          className="h-12 w-10 text-xl text-text-muted transition hover:text-text-primary"
        >
          −
        </button>
        <input
          type="number"
          min={props.min}
          max={props.max}
          value={props.value}
          onChange={(e) => {
            const n = parseInt(e.target.value, 10);
            if (Number.isFinite(n)) props.onChange(clampNum(n, props.min, props.max));
          }}
          className="w-0 flex-1 border-none bg-transparent text-center text-base font-semibold text-text-primary outline-none"
        />
        <button
          type="button"
          onClick={() => props.onChange(clampNum(props.value + 1, props.min, props.max))}
          className="h-12 w-10 text-xl text-text-muted transition hover:text-text-primary"
        >
          +
        </button>
      </div>
    </div>
  );
}

function SummaryChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-border-soft bg-surface-muted px-4 py-2 text-[13.5px] text-text-secondary">
      {children}
    </span>
  );
}
