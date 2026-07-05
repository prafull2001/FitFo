"use client";

/**
 * Shared program-editor building blocks used by the coach dashboard.
 *
 * These sit on top of the existing `weeks` JSONB program structure — they never
 * create a new program. `AiProgramEditBox` calls the preview-only backend
 * (`POST /coaching/programs/ai-edit/preview`) and hands the coach a diff +
 * warnings; applying just swaps `proposed_weeks` into the editor's local state,
 * which is then saved through the normal PATCH / approve / publish paths.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Loader2,
  Mic,
  RotateCcw,
  Sparkles,
  User,
  X,
} from "lucide-react";

import {
  previewProgramAiEdit,
  type ClientDeepDive,
  type ProgramAiEditPreview,
  type ProgramWeek,
} from "@/lib/coachingApi";

const panelCard = "rounded-3xl border border-border-soft bg-surface p-6 sm:p-7";
const fieldInput =
  "rounded-[10px] border border-border-soft bg-bg px-3 py-2.5 text-sm text-text-primary outline-none transition focus:border-primary";
const primaryBtn =
  "inline-flex items-center gap-2 rounded-[14px] bg-primary px-5 py-3 text-[14px] font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50";
const ghostBtn =
  "inline-flex items-center gap-2 rounded-[13px] border border-border-soft px-4 py-2.5 text-sm font-medium text-text-secondary transition hover:text-text-primary disabled:opacity-50";

// ── Client context ──────────────────────────────────────────────────────────

export interface ClientContextFields {
  name: string;
  goal?: string | null;
  experience?: string | null;
  daysPerWeek?: string | null;
  age?: string | null;
  height?: string | null;
  weight?: string | null;
  injuries?: string | null;
  avoidExercises: string[];
  equipment: string[];
  preferences: { label: string; value: string }[];
  notes: string[];
}

function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (value == null) return [];
  const text = String(value).trim();
  return text ? [text] : [];
}

function str(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatHeightInches(inches: number | null | undefined): string | null {
  if (inches == null || !Number.isFinite(inches) || inches <= 0) return null;
  return `${Math.floor(inches / 12)}′ ${Math.round(inches % 12)}″`;
}

function deriveBodyMetrics(deep: ClientDeepDive): {
  age: string | null;
  height: string | null;
  weight: string | null;
} {
  const intake = deep.intake;
  const extra = (intake?.extra ?? {}) as Record<string, unknown>;
  const bodyData =
    extra.body_data && typeof extra.body_data === "object"
      ? (extra.body_data as Record<string, unknown>)
      : {};
  const onboarding = (deep.mobile?.onboarding ?? {}) as Record<string, unknown>;
  const weightLogs = deep.weight?.length ? deep.weight : deep.mobile?.body_weight ?? [];

  const age = num(bodyData.age) ?? num(onboarding.age);
  const height = num(bodyData.height_inches) ?? num(onboarding.height_inches);
  let weight = num(bodyData.weight_lbs) ?? num(onboarding.weight_lbs);
  const latestLog = weightLogs[0] as { weight_lbs?: number | null } | undefined;
  if (latestLog?.weight_lbs != null) {
    weight = num(latestLog.weight_lbs) ?? weight;
  }

  return {
    age: age ? `${Math.round(age)} years` : null,
    height: formatHeightInches(height),
    weight: weight ? `${Math.round(weight)} lb` : null,
  };
}

/** Flatten a coach deep-dive payload into the fields the context panel shows. */
export function deriveClientContext(deep: ClientDeepDive | null | undefined): ClientContextFields | null {
  if (!deep) return null;
  const client = (deep.client ?? {}) as Record<string, unknown>;
  const intake = deep.intake ?? undefined;
  const extra = (intake?.extra ?? {}) as Record<string, unknown>;
  const mobile = deep.mobile ?? undefined;
  const onboarding = (mobile?.onboarding ?? {}) as Record<string, unknown>;
  const profile = (mobile?.profile ?? {}) as Record<string, unknown>;

  const name =
    str(client.preferred_name) ||
    str(client.name) ||
    str(profile.full_name) ||
    str(client.email) ||
    "Client";

  const injuries = [str(intake?.injuries), str(extra.pain_notes), toList(extra.pain_flags).join(", ") || null]
    .filter(Boolean)
    .join(" · ");

  const preferences: { label: string; value: string }[] = [];
  const sessionLength = str(intake?.time_per_session) || str(extra.session_length);
  if (sessionLength) preferences.push({ label: "Session length", value: `${sessionLength}` });
  const split = str(onboarding.training_split);
  if (split) preferences.push({ label: "Preferred split", value: split });
  const trainingDays = toList(extra.training_days);
  if (trainingDays.length) preferences.push({ label: "Training days", value: trainingDays.join(", ") });
  const motivation = str(intake?.motivation) || str(extra.goal_detail);
  if (motivation) preferences.push({ label: "Motivation", value: motivation });
  const nutrition = str(extra.nutrition_support);
  if (nutrition) preferences.push({ label: "Nutrition", value: nutrition });

  const notes = [str(extra.extra_notes), str(onboarding.custom_split_notes)].filter(Boolean) as string[];

  const body = deriveBodyMetrics(deep);

  return {
    name,
    goal: str(intake?.primary_goal) || str(client.goal_statement),
    experience: str(intake?.experience_level) || str(onboarding.experience_level),
    daysPerWeek: str(intake?.sessions_per_week) || str(onboarding.days_per_week),
    age: body.age,
    height: body.height,
    weight: body.weight,
    injuries: injuries || null,
    avoidExercises: toList(extra.avoid_exercises),
    equipment: toList(intake?.equipment).length ? toList(intake?.equipment) : toList(onboarding.available_equipment),
    preferences,
    notes,
  };
}

function ContextRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</span>
      <span className="text-[13.5px] leading-snug text-text-secondary">{value}</span>
    </div>
  );
}

/** Read-only side panel showing the client's intake / onboarding context. */
export function ClientContextPanel({
  deep,
  loading,
  className,
}: {
  deep: ClientDeepDive | null;
  loading?: boolean;
  className?: string;
}) {
  const ctx = useMemo(() => deriveClientContext(deep), [deep]);

  if (loading) {
    return (
      <div className={`${panelCard} flex items-center gap-3 text-sm text-text-muted ${className ?? ""}`}>
        <Loader2 className="animate-spin text-primary" size={18} /> Loading client…
      </div>
    );
  }
  if (!ctx) return null;

  return (
    <div className={`${panelCard} space-y-4 ${className ?? ""}`}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 text-primary-bright">
          <User size={17} />
        </span>
        <div>
          <h3 className="text-[15px] font-semibold text-text-primary">{ctx.name}</h3>
          <p className="text-[12px] text-text-muted">Intake & onboarding</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {ctx.goal ? <ContextRow label="Goal" value={ctx.goal} /> : null}
        {ctx.experience ? <ContextRow label="Experience" value={ctx.experience} /> : null}
        {ctx.daysPerWeek ? <ContextRow label="Days / week" value={ctx.daysPerWeek} /> : null}
        {ctx.age ? <ContextRow label="Age" value={ctx.age} /> : null}
        {ctx.height ? <ContextRow label="Height" value={ctx.height} /> : null}
        {ctx.weight ? <ContextRow label="Weight" value={ctx.weight} /> : null}
        {ctx.equipment.length ? <ContextRow label="Equipment" value={ctx.equipment.join(", ")} /> : null}
      </div>

      {ctx.injuries ? (
        <div className="rounded-[12px] border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-300">Injuries / limits</span>
          <p className="mt-0.5 text-[13px] leading-snug text-amber-100/90">{ctx.injuries}</p>
        </div>
      ) : null}

      {ctx.avoidExercises.length ? (
        <ContextRow label="Avoid" value={ctx.avoidExercises.join(", ")} />
      ) : null}

      {ctx.preferences.length ? (
        <div className="space-y-2 border-t border-border-soft pt-3">
          {ctx.preferences.map((p) => (
            <ContextRow key={p.label} label={p.label} value={p.value} />
          ))}
        </div>
      ) : null}

      {ctx.notes.length ? (
        <div className="space-y-1 border-t border-border-soft pt-3">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Notes</span>
          {ctx.notes.map((n, i) => (
            <p key={i} className="text-[13px] leading-snug text-text-secondary">
              {n}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ── Diff preview ────────────────────────────────────────────────────────────

export function ProgramDiffPreview({ preview }: { preview: ProgramAiEditPreview }) {
  const grouped = useMemo(() => {
    const map = new Map<string, { week: number; workout: string; changes: string[] }>();
    for (const d of preview.diff) {
      const key = `${d.week}::${d.workout}`;
      const existing = map.get(key);
      if (existing) existing.changes.push(d.change);
      else map.set(key, { week: d.week, workout: d.workout, changes: [d.change] });
    }
    return Array.from(map.values()).sort((a, b) => a.week - b.week);
  }, [preview.diff]);

  return (
    <div className="space-y-4">
      <div className="rounded-[12px] border border-primary/25 bg-primary/10 px-4 py-3">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">Proposed changes</p>
        <p className="mt-1 text-[14px] leading-relaxed text-text-primary">{preview.summary}</p>
      </div>

      {grouped.length ? (
        <div className="space-y-2">
          {grouped.map((g) => (
            <div key={`${g.week}-${g.workout}`} className="rounded-[12px] border border-border-soft bg-bg px-3.5 py-3">
              <p className="text-[12.5px] font-semibold text-text-secondary">
                Week {g.week}
                {g.workout && g.workout !== "—" ? ` · ${g.workout}` : ""}
              </p>
              <ul className="mt-1 space-y-1">
                {g.changes.map((c, i) => (
                  <li key={i} className="text-[13.5px] leading-snug text-text-primary">
                    <span className="text-primary">+</span> {c}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[13.5px] text-text-muted">No structural changes detected.</p>
      )}

      {preview.warnings.length ? (
        <div className="rounded-[12px] border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <p className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-amber-300">
            <AlertTriangle size={13} /> Coaching cautions
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            {preview.warnings.map((w, i) => (
              <li key={i} className="text-[13px] leading-snug text-amber-100/90">
                {w}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ── AI edit box (text + mic) ────────────────────────────────────────────────

export interface AiEditSource {
  programId?: string;
  planReviewJobId?: string;
  clientId?: string | null;
  weeks: ProgramWeek[];
  equipment?: string;
}

/** Minimal shape of the browser SpeechRecognition API (not in lib.dom types everywhere). */
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function AiProgramEditBox({
  source,
  applyScope = "all_weeks",
  onApply,
}: {
  source: AiEditSource;
  applyScope?: string;
  onApply: (weeks: ProgramWeek[]) => void;
}) {
  const [instruction, setInstruction] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ProgramAiEditPreview | null>(null);
  const [listening, setListening] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseTextRef = useRef("");
  const speechSupported = useMemo(() => getSpeechRecognition() !== null, []);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const toggleMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    baseTextRef.current = instruction ? instruction.trim() + " " : "";
    rec.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      setInstruction(baseTextRef.current + transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const runPreview = async () => {
    if (loading || !instruction.trim()) return;
    if (listening) recognitionRef.current?.stop();
    setLoading(true);
    setError(null);
    try {
      const result = await previewProgramAiEdit({
        program_id: source.programId,
        plan_review_job_id: source.planReviewJobId,
        client_id: source.clientId ?? undefined,
        weeks: source.programId || source.planReviewJobId ? undefined : source.weeks,
        instruction: instruction.trim(),
        apply_scope: applyScope,
        equipment: source.equipment,
      });
      setPreview(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't preview those changes. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const apply = () => {
    if (!preview) return;
    onApply(preview.proposed_weeks);
    setPreview(null);
    setInstruction("");
  };

  return (
    <div className={`${panelCard} space-y-4`}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 text-primary-bright">
          <Sparkles size={17} />
        </span>
        <div>
          <h3 className="text-[15px] font-semibold text-text-primary">Edit with FitFo</h3>
          <p className="text-[12px] text-text-muted">
            Describe the change in plain English — it only touches what you ask for.
            {loading ? " This can take up to a minute." : ""}
          </p>
        </div>
      </div>

      {preview ? (
        <>
          <ProgramDiffPreview preview={preview} />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={apply} className={primaryBtn}>
              <Check size={16} /> Apply changes
            </button>
            <button type="button" onClick={() => setPreview(null)} className={ghostBtn}>
              <RotateCcw size={15} /> Try again
            </button>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setInstruction("");
              }}
              className={ghostBtn}
            >
              <X size={15} /> Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="relative">
            <textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="Ask FitFo to change this program… e.g. “Have him squat twice a week — one heavy day at 3-5 reps and one lighter recovery day at 12-15 — and add hip hinges 3x a week.”"
              rows={4}
              className={`${fieldInput} w-full resize-none pr-12`}
            />
            {speechSupported ? (
              <button
                type="button"
                onClick={toggleMic}
                aria-label={listening ? "Stop dictation" : "Dictate instruction"}
                className={`absolute right-2.5 top-2.5 flex h-9 w-9 items-center justify-center rounded-full border transition ${
                  listening
                    ? "border-red-500/40 bg-red-500/15 text-red-300 animate-pulse"
                    : "border-border-soft bg-surface-muted text-text-secondary hover:text-text-primary"
                }`}
              >
                <Mic size={16} />
              </button>
            ) : null}
          </div>

          {error ? (
            <div className="flex items-center gap-2 rounded-[12px] border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
              <span className="shrink-0 text-red-400">!</span>
              {error}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] text-text-muted">
              {listening ? "Listening…" : "Preview before anything is saved."}
            </span>
            <button type="button" onClick={() => void runPreview()} disabled={loading || !instruction.trim()} className={primaryBtn}>
              {loading ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Previewing…
                </>
              ) : (
                <>
                  <Sparkles size={16} /> Preview changes
                </>
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
