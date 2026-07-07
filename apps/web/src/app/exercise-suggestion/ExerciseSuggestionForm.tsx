"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";

import {
  COARSE_GROUPS,
  EQUIPMENT,
  MOVEMENT_PATTERNS,
  MOVEMENTS,
  PRIMARY_MUSCLE_GROUPS,
} from "@/lib/exerciseSuggestionSql";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const MOVEMENT_OPTIONS: { value: (typeof MOVEMENTS)[number]; label: string }[] = [
  { value: "compound", label: "Compound — several muscles at once" },
  { value: "isolation", label: "Isolation — one muscle focus" },
  { value: "cardio", label: "Cardio — heart rate up" },
  { value: "mobility", label: "Mobility — stretch / flexibility" },
  { value: "stability", label: "Stability — balance / control" },
];

function labelize(value: string): string {
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function splitCsv(raw: string): string[] {
  const items: string[] = [];
  for (const part of raw.split(",")) {
    const clean = part.trim();
    if (clean && !items.includes(clean)) items.push(clean);
  }
  return items;
}

function asInt(raw: string): number | undefined {
  const n = parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function asNonNegativeInt(raw: string): number | undefined {
  const n = parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function isOption<T extends readonly string[]>(
  value: string | null | undefined,
  options: T,
): value is T[number] {
  return value != null && (options as readonly string[]).includes(value);
}

type ExerciseSuggestionAutofillFields = {
  name?: string;
  coarse_group?: string | null;
  primary_muscles?: string[];
  secondary_muscles?: string[];
  equipment?: string[];
  movement?: string | null;
  unilateral?: boolean | null;
  default_sets?: number | null;
  default_reps?: number | null;
  default_rest_sec?: number | null;
  default_duration_sec?: number | null;
  step_instructions?: string | null;
  benefits?: string | null;
  common_mistakes?: string | null;
  about?: string | null;
  movement_pattern?: string | null;
  primary_muscle_group?: string | null;
};

function applyAutofillFields(
  fields: ExerciseSuggestionAutofillFields,
  setters: {
    setName: (value: string) => void;
    setCoarseGroup: (value: string) => void;
    setPrimaryMuscles: (value: string) => void;
    setSecondaryMuscles: (value: string) => void;
    setEquipment: (value: string[]) => void;
    setMovement: (value: string) => void;
    setUnilateral: (value: boolean | null) => void;
    setSets: (value: string) => void;
    setReps: (value: string) => void;
    setRestSec: (value: string) => void;
    setDurationSec: (value: string) => void;
    setHowTo: (value: string) => void;
    setBenefits: (value: string) => void;
    setMistakes: (value: string) => void;
    setAbout: (value: string) => void;
    setMovementPattern: (value: string) => void;
    setPrimaryMuscleGroup: (value: string) => void;
  },
) {
  if (fields.name?.trim()) {
    setters.setName(fields.name.trim());
  }
  if (isOption(fields.coarse_group, COARSE_GROUPS)) {
    setters.setCoarseGroup(fields.coarse_group);
  }
  if (fields.primary_muscles?.length) {
    setters.setPrimaryMuscles(fields.primary_muscles.join(", "));
  }
  if (fields.secondary_muscles?.length) {
    setters.setSecondaryMuscles(fields.secondary_muscles.join(", "));
  }
  if (fields.equipment?.length) {
    setters.setEquipment(
      fields.equipment.filter((item) =>
        EQUIPMENT.includes(item as (typeof EQUIPMENT)[number]),
      ),
    );
  }
  if (isOption(fields.movement, MOVEMENTS)) {
    setters.setMovement(fields.movement);
  }
  if (fields.unilateral === true || fields.unilateral === false) {
    setters.setUnilateral(fields.unilateral);
  }
  if (fields.default_sets != null && fields.default_sets > 0) {
    setters.setSets(String(fields.default_sets));
  }
  if (fields.default_reps != null && fields.default_reps > 0) {
    setters.setReps(String(fields.default_reps));
  }
  if (fields.default_rest_sec != null && fields.default_rest_sec >= 0) {
    setters.setRestSec(String(fields.default_rest_sec));
  }
  if (fields.default_duration_sec != null && fields.default_duration_sec > 0) {
    setters.setDurationSec(String(fields.default_duration_sec));
  }
  if (fields.step_instructions?.trim()) {
    setters.setHowTo(fields.step_instructions.trim());
  }
  if (fields.benefits?.trim()) {
    setters.setBenefits(fields.benefits.trim());
  }
  if (fields.common_mistakes?.trim()) {
    setters.setMistakes(fields.common_mistakes.trim());
  }
  if (fields.about?.trim()) {
    setters.setAbout(fields.about.trim());
  }
  if (isOption(fields.movement_pattern, MOVEMENT_PATTERNS)) {
    setters.setMovementPattern(fields.movement_pattern);
  }
  if (isOption(fields.primary_muscle_group, PRIMARY_MUSCLE_GROUPS)) {
    setters.setPrimaryMuscleGroup(fields.primary_muscle_group);
  }
}

function buildAutofillRequest(input: {
  name: string;
  coarseGroup: string;
  primaryMuscles: string;
  secondaryMuscles: string;
  equipment: string[];
  movement: string;
  unilateral: boolean | null;
  sets: string;
  reps: string;
  restSec: string;
  durationSec: string;
  howTo: string;
  benefits: string;
  mistakes: string;
  about: string;
  movementPattern: string;
  primaryMuscleGroup: string;
  mediaUrl: string;
}) {
  return {
    name: input.name.trim(),
    coarse_group: input.coarseGroup || undefined,
    primary_muscles: splitCsv(input.primaryMuscles),
    secondary_muscles: splitCsv(input.secondaryMuscles),
    equipment: input.equipment,
    movement: input.movement || undefined,
    unilateral: input.unilateral ?? undefined,
    default_sets: asInt(input.sets),
    default_reps: asInt(input.reps),
    default_rest_sec: asNonNegativeInt(input.restSec),
    default_duration_sec: asInt(input.durationSec),
    step_instructions: input.howTo.trim() || undefined,
    benefits: input.benefits.trim() || undefined,
    common_mistakes: input.mistakes.trim() || undefined,
    about: input.about.trim() || undefined,
    movement_pattern: input.movementPattern || undefined,
    primary_muscle_group: input.primaryMuscleGroup || undefined,
    media_url: input.mediaUrl.trim() || undefined,
  };
}

function readEquipmentPrefill(raw: string | null): string[] {
  if (!raw?.trim()) {
    return [];
  }
  const items: string[] = [];
  for (const part of raw.split(",")) {
    const clean = part.trim().toLowerCase();
    if (clean && EQUIPMENT.includes(clean as (typeof EQUIPMENT)[number])) {
      items.push(clean);
    }
  }
  return items;
}

export function ExerciseSuggestionForm() {
  const searchParams = useSearchParams();
  const prefill = useMemo(
    () => ({
      name: searchParams.get("name")?.trim() ?? "",
      coarseGroup: searchParams.get("coarse_group"),
      primaryMuscles: searchParams.get("primary_muscles")?.trim() ?? "",
      primaryMuscleGroup: searchParams.get("primary_muscle_group"),
      movement: searchParams.get("movement"),
      sets: searchParams.get("sets")?.trim() ?? "",
      reps: searchParams.get("reps")?.trim() ?? "",
      restSec: searchParams.get("rest_sec")?.trim() ?? "",
      about: searchParams.get("about")?.trim() ?? "",
      email: searchParams.get("email")?.trim() ?? "",
      equipment: readEquipmentPrefill(searchParams.get("equipment")),
    }),
    [searchParams],
  );

  const [name, setName] = useState("");
  const [coarseGroup, setCoarseGroup] = useState("");
  const [primaryMuscles, setPrimaryMuscles] = useState("");
  const [secondaryMuscles, setSecondaryMuscles] = useState("");
  const [equipment, setEquipment] = useState<string[]>([]);
  const [movement, setMovement] = useState("");
  const [unilateral, setUnilateral] = useState<boolean | null>(null);
  const [sets, setSets] = useState("");
  const [reps, setReps] = useState("");
  const [restSec, setRestSec] = useState("");
  const [durationSec, setDurationSec] = useState("");
  const [howTo, setHowTo] = useState("");
  const [benefits, setBenefits] = useState("");
  const [mistakes, setMistakes] = useState("");
  const [about, setAbout] = useState("");
  const [movementPattern, setMovementPattern] = useState("");
  const [primaryMuscleGroup, setPrimaryMuscleGroup] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [email, setEmail] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [autofilling, setAutofilling] = useState(false);
  const [autofillNotice, setAutofillNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const autofillRanFor = useRef<string | null>(null);

  const fieldSetters = useMemo(
    () => ({
      setName,
      setCoarseGroup,
      setPrimaryMuscles,
      setSecondaryMuscles,
      setEquipment,
      setMovement,
      setUnilateral,
      setSets,
      setReps,
      setRestSec,
      setDurationSec,
      setHowTo,
      setBenefits,
      setMistakes,
      setAbout,
      setMovementPattern,
      setPrimaryMuscleGroup,
    }),
    [],
  );

  const runAutofill = useCallback(
    async (input: Parameters<typeof buildAutofillRequest>[0]) => {
      const exerciseName = input.name.trim();
      if (!exerciseName) {
        return;
      }

      setAutofilling(true);
      setAutofillNotice(null);
      try {
        const res = await fetch(`${API_BASE}/feedback/exercise-suggestion/autofill`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildAutofillRequest(input)),
        });
        if (!res.ok) {
          throw new Error(`Autofill failed (HTTP ${res.status}).`);
        }
        const data = (await res.json()) as {
          fields?: ExerciseSuggestionAutofillFields;
          ai_used?: boolean;
          error?: string | null;
        };
        if (data.fields) {
          applyAutofillFields(data.fields, fieldSetters);
        }
        if (data.error) {
          setAutofillNotice(data.error);
        } else if (data.ai_used) {
          setAutofillNotice(
            "We filled in the details with AI — review everything before you submit.",
          );
        } else {
          setAutofillNotice("We filled in what we could — add anything we missed.");
        }
      } catch (exc) {
        setAutofillNotice(
          exc instanceof Error
            ? exc.message
            : "Autofill unavailable — you can still submit manually.",
        );
      } finally {
        setAutofilling(false);
      }
    },
    [fieldSetters],
  );

  useEffect(() => {
    if (prefill.name) {
      setName(prefill.name);
    }
    if (isOption(prefill.coarseGroup, COARSE_GROUPS)) {
      setCoarseGroup(prefill.coarseGroup);
    }
    if (prefill.primaryMuscles) {
      setPrimaryMuscles(prefill.primaryMuscles);
    }
    if (isOption(prefill.primaryMuscleGroup, PRIMARY_MUSCLE_GROUPS)) {
      setPrimaryMuscleGroup(prefill.primaryMuscleGroup);
    }
    if (isOption(prefill.movement, MOVEMENTS)) {
      setMovement(prefill.movement);
    }
    if (prefill.sets) {
      setSets(prefill.sets);
    }
    if (prefill.reps) {
      setReps(prefill.reps);
    }
    if (prefill.restSec) {
      setRestSec(prefill.restSec);
    }
    if (prefill.about) {
      setAbout(prefill.about);
    }
    if (prefill.email) {
      setEmail(prefill.email);
    }
    if (prefill.equipment.length > 0) {
      setEquipment(prefill.equipment);
    }
  }, [prefill]);

  useEffect(() => {
    const exerciseName = prefill.name.trim();
    if (!exerciseName || autofillRanFor.current === exerciseName) {
      return;
    }
    autofillRanFor.current = exerciseName;

    void runAutofill({
      name: exerciseName,
      coarseGroup: isOption(prefill.coarseGroup, COARSE_GROUPS) ? prefill.coarseGroup : "",
      primaryMuscles: prefill.primaryMuscles,
      secondaryMuscles: "",
      equipment: prefill.equipment,
      movement: isOption(prefill.movement, MOVEMENTS) ? prefill.movement : "",
      unilateral: null,
      sets: prefill.sets,
      reps: prefill.reps,
      restSec: prefill.restSec,
      durationSec: "",
      howTo: "",
      benefits: "",
      mistakes: "",
      about: prefill.about,
      movementPattern: "",
      primaryMuscleGroup: isOption(prefill.primaryMuscleGroup, PRIMARY_MUSCLE_GROUPS)
        ? prefill.primaryMuscleGroup
        : "",
      mediaUrl: "",
    });
  }, [prefill, runAutofill]);

  const valid = useMemo(() => name.trim().length > 0, [name]);

  const filledCount = useMemo(() => {
    const checks = [
      coarseGroup,
      primaryMuscles,
      secondaryMuscles,
      equipment.length > 0,
      movement,
      unilateral != null,
      sets,
      reps,
      restSec,
      durationSec,
      howTo,
      benefits,
      mistakes,
      about,
      movementPattern,
      primaryMuscleGroup,
      mediaUrl,
      email,
    ];
    return checks.filter(Boolean).length;
  }, [
    about,
    benefits,
    coarseGroup,
    durationSec,
    email,
    equipment.length,
    howTo,
    mediaUrl,
    mistakes,
    movement,
    movementPattern,
    primaryMuscleGroup,
    primaryMuscles,
    reps,
    restSec,
    secondaryMuscles,
    sets,
    unilateral,
  ]);

  const toggleEquipment = (value: string) => {
    setEquipment((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value],
    );
  };

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/feedback/exercise-suggestion`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          coarse_group: coarseGroup || undefined,
          primary_muscles: splitCsv(primaryMuscles),
          secondary_muscles: splitCsv(secondaryMuscles),
          equipment,
          movement: movement || undefined,
          unilateral: unilateral ?? undefined,
          default_sets: asInt(sets),
          default_reps: asInt(reps),
          default_rest_sec: asNonNegativeInt(restSec),
          default_duration_sec: asInt(durationSec),
          step_instructions: howTo.trim() || undefined,
          benefits: benefits.trim() || undefined,
          common_mistakes: mistakes.trim() || undefined,
          about: about.trim() || undefined,
          movement_pattern: movementPattern || undefined,
          primary_muscle_group: primaryMuscleGroup || undefined,
          media_url: mediaUrl.trim() || undefined,
          submitter_email: email.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        let message = `Something went wrong (HTTP ${res.status}).`;
        try {
          message = JSON.parse(body).detail || message;
        } catch {
          /* keep default */
        }
        throw new Error(message);
      }
      setDone(true);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="rounded-3xl border border-emerald-700/50 bg-emerald-950/30 p-6 sm:p-8">
        <h2
          className="text-xl font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Thanks — your suggestion is in.
        </h2>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          Our team reviews every suggestion. If it&apos;s a good fit, you&apos;ll
          see it appear in the Fitfo exercise library within a few days.
        </p>
        <p className="mt-4 text-sm text-[var(--text-muted)]">— Fitfo</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[var(--border-soft)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--text-secondary)]">
        {autofilling ? (
          <>Filling in the details with AI…</>
        ) : (
          <>
            Only the exercise name is required. The more you fill in, the faster we
            can add it — {filledCount} of 18 optional fields completed.
          </>
        )}
      </div>

      {autofillNotice && !autofilling ? (
        <div className="rounded-xl border border-[var(--border-soft)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--text-secondary)]">
          {autofillNotice}
        </div>
      ) : null}

      <Section
        title="Exercise name"
        required
        description="What should we call this in the library?"
      >
        <input
          className={inputClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Incline Dumbbell Press"
          maxLength={200}
        />
        {name.trim() && !autofilling ? (
          <button
            type="button"
            onClick={() =>
              void runAutofill({
                name,
                coarseGroup,
                primaryMuscles,
                secondaryMuscles,
                equipment,
                movement,
                unilateral,
                sets,
                reps,
                restSec,
                durationSec,
                howTo,
                benefits,
                mistakes,
                about,
                movementPattern,
                primaryMuscleGroup,
                mediaUrl,
              })
            }
            className="mt-3 w-fit rounded-full border border-[var(--border)] px-4 py-2 text-[13px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--primary)] hover:text-[var(--text-primary)]"
          >
            Autofill with AI
          </button>
        ) : null}
      </Section>

      <Section
        title="Muscles & category"
        description="Helps us file the exercise and tag what it works."
      >
        <Field
          label="Coarse group"
          hint="Pick one — where it lives in the library (chest, back, legs…)."
        >
          <div className="flex flex-wrap gap-2">
            {COARSE_GROUPS.map((group) => (
              <Chip
                key={group}
                label={labelize(group)}
                selected={coarseGroup === group}
                onToggle={() =>
                  setCoarseGroup(coarseGroup === group ? "" : group)
                }
              />
            ))}
          </div>
        </Field>

        <Field
          label="Primary muscles"
          hint="Main movers, comma-separated. Example: chest, shoulders"
        >
          <input
            className={inputClass}
            value={primaryMuscles}
            onChange={(e) => setPrimaryMuscles(e.target.value)}
            placeholder="chest, shoulders"
          />
        </Field>

        <Field
          label="Secondary muscles"
          hint="Helper muscles, comma-separated. Example: triceps"
        >
          <input
            className={inputClass}
            value={secondaryMuscles}
            onChange={(e) => setSecondaryMuscles(e.target.value)}
            placeholder="triceps"
          />
        </Field>
      </Section>

      <Section
        title="Equipment & movement"
        description="What you need and what kind of lift it is."
      >
        <Field label="Equipment" hint="Select everything needed.">
          <div className="flex flex-wrap gap-2">
            {EQUIPMENT.map((item) => (
              <Chip
                key={item}
                label={labelize(item)}
                selected={equipment.includes(item)}
                onToggle={() => toggleEquipment(item)}
              />
            ))}
          </div>
        </Field>

        <Field label="Movement type">
          <div className="flex flex-col gap-2">
            {MOVEMENT_OPTIONS.map((opt) => (
              <OptionRow
                key={opt.value}
                name="movement"
                label={opt.label}
                checked={movement === opt.value}
                onSelect={() =>
                  setMovement(movement === opt.value ? "" : opt.value)
                }
              />
            ))}
          </div>
        </Field>

        <Field label="Unilateral" hint="One side at a time?">
          <div className="flex flex-wrap gap-2">
            <Chip
              label="Yes — one side at a time"
              selected={unilateral === true}
              onToggle={() => setUnilateral(unilateral === true ? null : true)}
            />
            <Chip
              label="No — both sides together"
              selected={unilateral === false}
              onToggle={() => setUnilateral(unilateral === false ? null : false)}
            />
          </div>
        </Field>
      </Section>

      <Section
        title="Default workout prescription"
        description="Typical starting sets / reps / rest. Leave blank if unsure."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Default sets" hint="e.g. 3">
            <input
              className={inputClass}
              value={sets}
              onChange={(e) => setSets(e.target.value)}
              placeholder="3"
              inputMode="numeric"
            />
          </Field>
          <Field label="Default reps" hint="e.g. 10">
            <input
              className={inputClass}
              value={reps}
              onChange={(e) => setReps(e.target.value)}
              placeholder="10"
              inputMode="numeric"
            />
          </Field>
          <Field label="Rest between sets (sec)" hint="e.g. 90">
            <input
              className={inputClass}
              value={restSec}
              onChange={(e) => setRestSec(e.target.value)}
              placeholder="90"
              inputMode="numeric"
            />
          </Field>
          <Field
            label="Duration (sec)"
            hint="Only for timed moves like planks or cardio."
          >
            <input
              className={inputClass}
              value={durationSec}
              onChange={(e) => setDurationSec(e.target.value)}
              placeholder="Leave blank for rep-based"
              inputMode="numeric"
            />
          </Field>
        </div>
      </Section>

      <Section
        title="Coaching details"
        description="This is what athletes will read in the app."
      >
        <Field
          label="Step-by-step instructions"
          hint="Number each step on its own line — we'll format it for the app."
        >
          <textarea
            className={`${inputClass} min-h-[120px] resize-y`}
            value={howTo}
            onChange={(e) => setHowTo(e.target.value)}
            placeholder={
              "1. Set an incline bench to 30–45°.\n2. Press dumbbells up until arms are extended.\n3. Lower with control to chest level."
            }
          />
        </Field>

        <Field
          label="Benefits"
          hint="Short phrases, comma-separated. Example: Targets upper chest, Allows independent arm loading"
        >
          <textarea
            className={`${inputClass} min-h-[80px] resize-y`}
            value={benefits}
            onChange={(e) => setBenefits(e.target.value)}
            placeholder="Targets upper chest, Allows independent arm loading"
          />
        </Field>

        <Field
          label="Common mistakes"
          hint="Short phrases, comma-separated. Example: Flaring elbows too wide, Bench angle too steep"
        >
          <textarea
            className={`${inputClass} min-h-[80px] resize-y`}
            value={mistakes}
            onChange={(e) => setMistakes(e.target.value)}
            placeholder="Flaring elbows too wide, Bench angle too steep"
          />
        </Field>

        <Field
          label="About"
          hint="Optional background paragraph — history, who popularized it, etc."
        >
          <textarea
            className={`${inputClass} min-h-[80px] resize-y`}
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            placeholder="A short paragraph of context, or leave blank."
          />
        </Field>
      </Section>

      <Section
        title="Advanced tags"
        description="Optional — skip if you're not sure."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Movement pattern" hint="Biomechanics tag. Skip if unsure.">
            <select
              className={inputClass}
              value={movementPattern}
              onChange={(e) => setMovementPattern(e.target.value)}
            >
              <option value="">Not sure / skip</option>
              {MOVEMENT_PATTERNS.map((pattern) => (
                <option key={pattern} value={pattern}>
                  {labelize(pattern)}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label="Primary muscle group"
            hint="Finer taxonomy than coarse group. Skip if unsure."
          >
            <select
              className={inputClass}
              value={primaryMuscleGroup}
              onChange={(e) => setPrimaryMuscleGroup(e.target.value)}
            >
              <option value="">Not sure / skip</option>
              {PRIMARY_MUSCLE_GROUPS.map((group) => (
                <option key={group} value={group}>
                  {labelize(group)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Section>

      <Section
        title="Media & contact"
        description="So we can see the move and reach you if needed."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Link to image or video">
            <input
              className={inputClass}
              value={mediaUrl}
              onChange={(e) => setMediaUrl(e.target.value)}
              placeholder="https://…"
              inputMode="url"
            />
          </Field>
          <Field label="Your email">
            <input
              className={inputClass}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@email.com"
              inputMode="email"
              autoComplete="email"
            />
          </Field>
        </div>
      </Section>

      {error && (
        <div className="rounded-xl border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <button
          onClick={() => void submit()}
          disabled={!valid || submitting}
          className="cta-lift w-full rounded-xl bg-[var(--primary)] px-5 py-3.5 text-base font-bold text-white shadow disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:px-8"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {submitting ? "Submitting…" : "Submit suggestion"}
        </button>
        {!valid && (
          <p className="text-xs text-[var(--text-muted)]">
            Add the exercise name to submit — everything else helps us add it faster.
          </p>
        )}
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition focus:border-[var(--primary-bright)]";

function Section({
  title,
  description,
  required,
  children,
}: {
  title: string;
  description: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-7">
      <h2
        className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {title}
        {required ? <span className="text-red-500"> *</span> : null}
      </h2>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">{description}</p>
      <div className="mt-5 space-y-5">{children}</div>
    </section>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm text-[var(--text-secondary)]">
      <span className="font-medium text-[var(--text-primary)]">{label}</span>
      {hint ? <span className="text-[13px] text-[var(--text-muted)]">{hint}</span> : null}
      {children}
    </label>
  );
}

function Chip({
  label,
  selected,
  onToggle,
}: {
  label: string;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`rounded-full border px-4 py-2 text-[13px] transition ${
        selected
          ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--text-primary)]"
          : "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]"
      }`}
    >
      {label}
    </button>
  );
}

function OptionRow({
  name,
  label,
  checked,
  onSelect,
}: {
  name: string;
  label: string;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-[14px] transition ${
        checked
          ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--text-primary)]"
          : "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]"
      }`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        onClick={onSelect}
        className="accent-[var(--primary)]"
      />
      <span>{label}</span>
    </label>
  );
}
