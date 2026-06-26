"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import {
  assignTemplateBulk,
  createProgram,
  generateProgram,
  type BulkAssignResult,
  type CoachProgram,
  type CohortClient,
  type GeneratedProgram,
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

function programToWeeks(p: CoachProgram | { weeks: ProgramWeek[] }): DraftWeek[] {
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

// ── Launch brief (the wizard questions) ───────────────────────────────────
interface Brief {
  goal: string;
  audience: string;
  experience: string;
  daysPerWeek: number;
  weeks: number;
  split: string;
  equipment: string;
  sessionLength: string;
  coachingStyle: string;
  extraNotes: string;
  instagram: string;
  tiktok: string;
  programName: string;
}

const emptyBrief = (): Brief => ({
  goal: "",
  audience: "",
  experience: "intermediate",
  daysPerWeek: 4,
  weeks: 6,
  split: "",
  equipment: "full_gym",
  sessionLength: "",
  coachingStyle: "",
  extraNotes: "",
  instagram: "",
  tiktok: "",
  programName: "",
});

interface Choice {
  value: string;
  label: string;
  hint?: string;
}

const GOALS: Choice[] = [
  { value: "muscle_gain", label: "Muscle gain", hint: "Hypertrophy & size" },
  { value: "fat_loss", label: "Fat loss", hint: "Lean out, keep muscle" },
  { value: "strength", label: "Strength", hint: "Get strong on the big lifts" },
  { value: "athlete", label: "Athletic performance", hint: "Power, speed, conditioning" },
  { value: "beginner", label: "Beginner foundations", hint: "Build the basics" },
  { value: "general", label: "General fitness", hint: "Look & feel better" },
];

const EXPERIENCE: Choice[] = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
];

const SPLITS: Choice[] = [
  { value: "", label: "Let AI decide" },
  { value: "full_body", label: "Full body" },
  { value: "upper_lower", label: "Upper / Lower" },
  { value: "push_pull_legs", label: "Push / Pull / Legs" },
  { value: "body_part", label: "Body-part split" },
];

const EQUIPMENT: Choice[] = [
  { value: "full_gym", label: "Full gym" },
  { value: "dumbbells", label: "Dumbbells + bench" },
  { value: "home_gym", label: "Home gym" },
  { value: "minimal", label: "Minimal / bands" },
  { value: "bodyweight", label: "Bodyweight only" },
];

const SESSION_LENGTHS: Choice[] = [
  { value: "", label: "Flexible" },
  { value: "30 minutes", label: "~30 min" },
  { value: "45 minutes", label: "~45 min" },
  { value: "60 minutes", label: "~60 min" },
  { value: "75+ minutes", label: "75+ min" },
];

/** Map an AI-generated program (CoachProgram-shaped weeks) into an editor draft. */
function generatedToDraft(result: GeneratedProgram): Draft {
  const description = [result.description?.trim(), result.coach_notes?.trim()]
    .filter(Boolean)
    .join("\n\n");
  return {
    id: null,
    name: result.name,
    description,
    weeks: programToWeeks({ weeks: result.weeks }),
  };
}

export function ProgramsPanel({ clients }: { clients: CohortClient[] }) {
  const [step, setStep] = useState<Step>("start");
  const [brief, setBrief] = useState<Brief>(emptyBrief);

  const [draft, setDraft] = useState<Draft>({ id: null, name: "", description: "", weeks: [] });
  const [activeWeek, setActiveWeek] = useState(0);
  const [genWarnings, setGenWarnings] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);

  const [bulkResult, setBulkResult] = useState<BulkAssignResult | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const communitySize = clients.length;

  const mutate = (fn: (d: Draft) => void) => {
    setDraft((prev) => {
      const next: Draft = JSON.parse(JSON.stringify(prev));
      fn(next);
      return next;
    });
  };

  // Heart of the launch flow: turn the coach's brief into a structured program.
  const generate = async () => {
    if (generating) return;
    if (!brief.goal) {
      setError("Pick a goal so the AI knows what to build.");
      return;
    }
    setGenerating(true);
    setError(null);
    setGenWarnings([]);
    try {
      const result = await generateProgram({
        goal: brief.goal,
        audience: brief.audience.trim() || undefined,
        experience_level: brief.experience || undefined,
        days_per_week: brief.daysPerWeek,
        weeks: brief.weeks,
        split: brief.split || undefined,
        equipment: brief.equipment || undefined,
        session_length: brief.sessionLength || undefined,
        coaching_style: brief.coachingStyle.trim() || undefined,
        extra_notes: brief.extraNotes.trim() || undefined,
        instagram_handle: brief.instagram.trim().replace(/^@+/, "") || undefined,
        tiktok_handle: brief.tiktok.trim().replace(/^@+/, "") || undefined,
        program_name: brief.programName.trim() || undefined,
      });
      setDraft(generatedToDraft(result));
      setGenWarnings(result.warnings ?? []);
      setActiveWeek(0);
      setStep("build");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't generate the program. Try again.");
    } finally {
      setGenerating(false);
    }
  };

  // Approve the reviewed draft. With a roster, broadcast it to the community;
  // with zero clients (the from-scratch creator), save it to the library so it's
  // ready to launch (presale / invite wiring comes next).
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
      if (communitySize > 0) {
        const res = await assignTemplateBulk({
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
        });
        setBulkResult(res);
      } else {
        const created = await createProgram({
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
          is_template: true,
        });
        setDraft((d) => ({ ...d, id: created.id }));
        setBulkResult(null);
      }
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to publish.");
    } finally {
      setSaving(false);
    }
  };

  const resetFlow = () => {
    setBrief(emptyBrief());
    setDraft({ id: null, name: "", description: "", weeks: [] });
    setGenWarnings([]);
    setBulkResult(null);
    setStep("start");
    setError(null);
  };

  const totals = useMemo(() => countTotals(draft), [draft]);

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
        <LaunchBriefStep
          brief={brief}
          setBrief={setBrief}
          generating={generating}
          communitySize={communitySize}
          onGenerate={() => void generate()}
        />
      ) : step === "build" ? (
        <BuildStep
          draft={draft}
          activeWeek={activeWeek}
          setActiveWeek={setActiveWeek}
          mutate={mutate}
          warnings={genWarnings}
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
          publishLabel={communitySize > 0 ? `Approve & send to all ${communitySize}` : "Approve & save"}
          onBack={() => setStep("build")}
          onPublish={() => void publish()}
        />
      ) : (
        <DoneStep
          communitySize={communitySize}
          name={draft.name}
          bulkResult={bulkResult}
          onAnother={resetFlow}
          onEdit={() => setStep("build")}
        />
      )}
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  const steps: { key: Step; label: string }[] = [
    { key: "start", label: "Build" },
    { key: "build", label: "Review" },
    { key: "review", label: "Launch" },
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

// ── Step 1: Launch brief wizard ────────────────────────────────────────────

const BRIEF_SCREENS = ["Goal", "Training", "Equipment", "Your voice"] as const;

function LaunchBriefStep(props: {
  brief: Brief;
  setBrief: (updater: (b: Brief) => Brief) => void;
  generating: boolean;
  communitySize: number;
  onGenerate: () => void;
}) {
  const { brief, setBrief, generating, communitySize, onGenerate } = props;
  const [sub, setSub] = useState(0);
  const set = <K extends keyof Brief>(key: K, value: Brief[K]) =>
    setBrief((b) => ({ ...b, [key]: value }));

  const last = BRIEF_SCREENS.length - 1;
  const canNext = sub !== 0 || Boolean(brief.goal);

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <div>
        <h2
          className="text-[26px] font-semibold tracking-[-0.4px] text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Build your coaching program
        </h2>
        <p className="mt-1 text-sm text-text-muted">
          Answer a few questions and FitFo drafts a full multi-week program in your style —
          {communitySize > 0
            ? ` ready to send to your ${communitySize} member${communitySize === 1 ? "" : "s"}.`
            : " ready to launch your paid community, even before you have a single client."}
        </p>
      </div>

      {/* Sub-step progress */}
      <div className="flex items-center gap-2">
        {BRIEF_SCREENS.map((label, i) => (
          <div key={label} className="flex flex-1 flex-col gap-1.5">
            <span
              className={`h-1 rounded-full transition ${
                i <= sub ? "bg-primary" : "bg-border-soft"
              }`}
            />
            <span
              className={`text-[11px] font-semibold uppercase tracking-wide ${
                i === sub ? "text-text-secondary" : "text-text-muted"
              }`}
            >
              {label}
            </span>
          </div>
        ))}
      </div>

      <div className={panelCard}>
        {sub === 0 ? (
          <div className="space-y-6">
            <Question
              title="What's the goal?"
              subtitle="The outcome this program delivers for your community."
            >
              <ChoiceGrid
                options={GOALS}
                value={brief.goal}
                onChange={(v) => set("goal", v)}
              />
            </Question>
            <Question
              title="Who is this for?"
              subtitle="Optional — describe your ideal client so the program fits them."
            >
              <textarea
                value={brief.audience}
                onChange={(e) => set("audience", e.target.value)}
                placeholder="e.g. Busy women 25–40 who train at home and want to lose fat without crash dieting."
                rows={3}
                className={`${fieldInput} w-full resize-none`}
              />
            </Question>
          </div>
        ) : sub === 1 ? (
          <div className="space-y-6">
            <Question title="Experience level" subtitle="Who you're programming for.">
              <Chips options={EXPERIENCE} value={brief.experience} onChange={(v) => set("experience", v)} />
            </Question>
            <Question title="How often do they train?" subtitle="Days per week and how long the program runs.">
              <div className="flex flex-wrap items-end gap-5">
                <NumberStepper label="Days / week" min={1} max={7} value={brief.daysPerWeek} onChange={(n) => set("daysPerWeek", n)} />
                <NumberStepper label="Weeks" min={1} max={16} value={brief.weeks} onChange={(n) => set("weeks", n)} />
              </div>
            </Question>
            <Question title="Preferred split" subtitle="How you like to organize the training week.">
              <Chips options={SPLITS} value={brief.split} onChange={(v) => set("split", v)} />
            </Question>
          </div>
        ) : sub === 2 ? (
          <div className="space-y-6">
            <Question title="What equipment do they have?" subtitle="The program only uses what your clients can access.">
              <Chips options={EQUIPMENT} value={brief.equipment} onChange={(v) => set("equipment", v)} />
            </Question>
            <Question title="Session length" subtitle="Roughly how long each workout should take.">
              <Chips options={SESSION_LENGTHS} value={brief.sessionLength} onChange={(v) => set("sessionLength", v)} />
            </Question>
          </div>
        ) : (
          <div className="space-y-6">
            <Question
              title="Your coaching style"
              subtitle="How you coach — FitFo writes the program notes in your voice."
            >
              <textarea
                value={brief.coachingStyle}
                onChange={(e) => set("coachingStyle", e.target.value)}
                placeholder="e.g. High intensity, progressive overload, big focus on form and mind-muscle connection. I keep it simple and sustainable."
                rows={3}
                className={`${fieldInput} w-full resize-none`}
              />
            </Question>
            <Question
              title="Your method or content"
              subtitle="Optional — paste TikTok/IG captions or describe your signature method to bake it in."
            >
              <textarea
                value={brief.extraNotes}
                onChange={(e) => set("extraNotes", e.target.value)}
                placeholder="Paste captions, notes, or describe the principles you always coach by…"
                rows={4}
                className={`${fieldInput} w-full resize-none`}
              />
            </Question>
            <Question
              title="Your TikTok & Instagram"
              subtitle="Optional — add your handles and we'll pull your content to learn your style."
            >
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="flex flex-1 items-center overflow-hidden rounded-[13px] border border-border-soft bg-bg">
                  <span className="pl-3.5 pr-1.5 text-[13px] font-medium text-text-muted">@</span>
                  <input
                    value={brief.instagram}
                    onChange={(e) => set("instagram", e.target.value.replace(/^@+/, ""))}
                    placeholder="instagram handle"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-0 flex-1 border-none bg-transparent py-2.5 pr-3.5 text-[14px] text-text-primary outline-none placeholder:text-text-muted"
                  />
                </div>
                <div className="flex flex-1 items-center overflow-hidden rounded-[13px] border border-border-soft bg-bg">
                  <span className="pl-3.5 pr-1.5 text-[13px] font-medium text-text-muted">@</span>
                  <input
                    value={brief.tiktok}
                    onChange={(e) => set("tiktok", e.target.value.replace(/^@+/, ""))}
                    placeholder="tiktok handle"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-0 flex-1 border-none bg-transparent py-2.5 pr-3.5 text-[14px] text-text-primary outline-none placeholder:text-text-muted"
                  />
                </div>
              </div>
            </Question>
            <Question title="Program name" subtitle="Optional — leave blank and AI will name it for you.">
              <input
                value={brief.programName}
                onChange={(e) => set("programName", e.target.value)}
                placeholder="e.g. The 6-Week Recomp"
                className={`${fieldInput} w-full`}
              />
            </Question>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 pb-2">
        <button
          type="button"
          onClick={() => setSub((s) => Math.max(0, s - 1))}
          disabled={sub === 0 || generating}
          className={`${ghostBtn} disabled:opacity-40`}
        >
          <ArrowLeft size={16} /> Back
        </button>

        {sub < last ? (
          <button
            type="button"
            onClick={() => canNext && setSub((s) => Math.min(last, s + 1))}
            disabled={!canNext}
            className={primaryBtn}
          >
            Continue <ArrowRight size={18} strokeWidth={2.2} />
          </button>
        ) : (
          <button type="button" onClick={onGenerate} disabled={generating} className={primaryBtn}>
            {generating ? (
              <>
                <Loader2 size={18} className="animate-spin" /> Generating your program…
              </>
            ) : (
              <>Generate program</>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

function Question(props: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div>
      <h3
        className="text-[17px] font-semibold tracking-[-0.2px] text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {props.title}
      </h3>
      {props.subtitle ? (
        <p className="mt-1 text-[13.5px] text-text-muted">{props.subtitle}</p>
      ) : null}
      <div className="mt-3.5">{props.children}</div>
    </div>
  );
}

function ChoiceGrid(props: {
  options: Choice[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {props.options.map((opt) => {
        const selected = opt.value === props.value;
        return (
          <button
            key={opt.value || "default"}
            type="button"
            onClick={() => props.onChange(opt.value)}
            className={`flex items-center gap-3 rounded-[14px] border px-4 py-3.5 text-left transition ${
              selected
                ? "border-primary/50 bg-primary/10"
                : "border-border-soft bg-bg hover:border-primary/25"
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-semibold text-text-primary">{opt.label}</span>
              {opt.hint ? (
                <span className="block truncate text-[12.5px] text-text-muted">{opt.hint}</span>
              ) : null}
            </span>
            {selected ? <Check size={18} className="shrink-0 text-primary" /> : null}
          </button>
        );
      })}
    </div>
  );
}

function Chips(props: {
  options: Choice[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {props.options.map((opt) => {
        const selected = opt.value === props.value;
        return (
          <button
            key={opt.value || "default"}
            type="button"
            onClick={() => props.onChange(opt.value)}
            className={`rounded-full border px-4 py-2 text-[13.5px] font-semibold transition ${
              selected
                ? "border-primary/50 bg-primary/15 text-primary-bright"
                : "border-border-soft bg-bg text-text-secondary hover:border-primary/25 hover:text-text-primary"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function BuildStep(props: {
  draft: Draft;
  activeWeek: number;
  setActiveWeek: (n: number) => void;
  mutate: (fn: (d: Draft) => void) => void;
  warnings: string[];
  onBack: () => void;
  onReview: () => void;
}) {
  const { draft, activeWeek, setActiveWeek, mutate, warnings, onBack, onReview } = props;
  const wi = Math.min(activeWeek, Math.max(0, draft.weeks.length - 1));
  const week = draft.weeks[wi];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-[14px] border border-primary/25 bg-primary/10 px-4 py-3 text-[13.5px] text-text-secondary">
        <Sparkles size={16} className="shrink-0 text-primary-bright" />
        FitFo drafted this from your brief. Review and edit anything — then approve it.
      </div>

      {warnings.length ? (
        <div className="rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[13px] text-amber-200/90">
          <ul className="list-disc space-y-1 pl-4">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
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
        <textarea
          value={draft.description}
          onChange={(e) => mutate((d) => void (d.description = e.target.value))}
          placeholder="Program description & coaching notes…"
          rows={3}
          className="mt-1 w-full resize-none border-none bg-transparent text-[14.5px] leading-relaxed text-text-secondary outline-none placeholder:text-text-muted/60"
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
          <ArrowLeft size={16} /> Back to brief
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
        {draft.description.trim() ? (
          <p className="mt-2 max-w-2xl whitespace-pre-line text-[14.5px] leading-relaxed text-text-secondary">
            {draft.description}
          </p>
        ) : null}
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
          {saving ? "Saving…" : publishLabel}
          {!saving ? <ArrowRight size={18} strokeWidth={2.2} /> : null}
        </button>
      </div>
    </div>
  );
}

function DoneStep(props: {
  communitySize: number;
  name: string;
  bulkResult: BulkAssignResult | null;
  onAnother: () => void;
  onEdit: () => void;
}) {
  const { communitySize, name, bulkResult, onAnother, onEdit } = props;
  const broadcasted = communitySize > 0;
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
        {broadcasted
          ? `“${name}” sent to ${sentCount} client${sentCount === 1 ? "" : "s"}.`
          : `“${name}” is ready to launch.`}
      </h2>
      <p className="mt-2.5 max-w-md text-[15px] leading-relaxed text-text-secondary">
        {broadcasted
          ? `It's live in their apps now and replaced each one's previous active program.${
              failedCount ? ` ${failedCount} couldn't be sent — try again.` : ""
            }`
          : "Saved to your program library. Next up: create your presale page and invite your founding members."}
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={onAnother} className={primaryBtn}>
          <Plus size={17} /> Build another
        </button>
        <button type="button" onClick={onEdit} className={ghostBtn}>
          Keep editing
        </button>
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
      <div className="flex w-[108px] items-center overflow-hidden rounded-[13px] border border-border-soft bg-bg">
        <button
          type="button"
          onClick={() => props.onChange(clampNum(props.value - 1, props.min, props.max))}
          className="flex h-11 w-9 shrink-0 items-center justify-center text-xl leading-none text-text-muted transition hover:text-text-primary"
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
          className="flex h-11 w-9 shrink-0 items-center justify-center text-xl leading-none text-text-muted transition hover:text-text-primary"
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
