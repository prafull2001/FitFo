"use client";

import { useMemo, useState } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const MUSCLE_GROUPS = [
  { value: "chest", label: "Chest" },
  { value: "back", label: "Back" },
  { value: "shoulders", label: "Shoulders" },
  { value: "arms", label: "Arms" },
  { value: "legs", label: "Legs" },
  { value: "core", label: "Core" },
  { value: "cardio", label: "Cardio" },
  { value: "mobility", label: "Mobility" },
] as const;

const EQUIPMENT_OPTIONS = [
  "Bodyweight",
  "Dumbbell",
  "Barbell",
  "Kettlebell",
  "Cable",
  "Machine",
  "Bands",
  "Other",
] as const;

const MOVEMENT_OPTIONS = [
  { value: "compound", label: "Compound — works several muscles at once" },
  { value: "isolation", label: "Isolation — targets one muscle" },
  { value: "cardio", label: "Cardio — gets your heart rate up" },
  { value: "mobility", label: "Mobility — stretching or flexibility" },
  { value: "stability", label: "Stability — balance and control" },
] as const;

export function ExerciseSuggestionForm() {
  const [name, setName] = useState("");
  const [muscleGroups, setMuscleGroups] = useState<string[]>([]);
  const [equipment, setEquipment] = useState<string[]>([]);
  const [movement, setMovement] = useState("");
  const [unilateral, setUnilateral] = useState<boolean | null>(null);
  const [sets, setSets] = useState("");
  const [reps, setReps] = useState("");
  const [restSec, setRestSec] = useState("");
  const [howTo, setHowTo] = useState("");
  const [benefits, setBenefits] = useState("");
  const [mistakes, setMistakes] = useState("");
  const [about, setAbout] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [email, setEmail] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // The exercise name is the only required field.
  const valid = useMemo(() => name.trim().length > 0, [name]);

  const toggle = (list: string[], value: string, set: (v: string[]) => void) => {
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };

  const asInt = (raw: string): number | undefined => {
    const n = parseInt(raw.trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : undefined;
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
          muscle_groups: muscleGroups,
          equipment,
          movement: movement || undefined,
          unilateral: unilateral ?? undefined,
          default_sets: asInt(sets),
          default_reps: asInt(reps),
          default_rest_sec: asInt(restSec),
          step_instructions: howTo.trim() || undefined,
          benefits: benefits.trim() || undefined,
          common_mistakes: mistakes.trim() || undefined,
          about: about.trim() || undefined,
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
          see it appear in the Fitfo exercise library.
        </p>
        <p className="mt-4 text-sm text-[var(--text-muted)]">— Fitfo</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-7">
        <h2
          className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          What&apos;s the exercise called? <span className="text-red-500">*</span>
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          The only thing we need — everything below is optional.
        </p>
        <div className="mt-4">
          <input
            className={inputClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Bulgarian Split Squat"
            maxLength={200}
          />
        </div>
      </section>

      <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-7">
        <h2
          className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Which muscles does it work?{" "}
          <span className="text-sm font-normal text-[var(--text-muted)]">
            (optional)
          </span>
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Pick as many as apply.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {MUSCLE_GROUPS.map((g) => (
            <Chip
              key={g.value}
              label={g.label}
              selected={muscleGroups.includes(g.value)}
              onToggle={() => toggle(muscleGroups, g.value, setMuscleGroups)}
            />
          ))}
        </div>
      </section>

      <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-7">
        <h2
          className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          The details{" "}
          <span className="text-sm font-normal text-[var(--text-muted)]">
            (all optional — share what you know)
          </span>
        </h2>

        <div className="mt-5 space-y-5">
          <div>
            <p className="text-sm text-[var(--text-secondary)]">
              What do you need to do it?
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {EQUIPMENT_OPTIONS.map((e) => (
                <Chip
                  key={e}
                  label={e}
                  selected={equipment.includes(e)}
                  onToggle={() => toggle(equipment, e, setEquipment)}
                />
              ))}
            </div>
          </div>

          <div>
            <p className="text-sm text-[var(--text-secondary)]">
              What kind of exercise is it?
            </p>
            <div className="mt-2 flex flex-col gap-2">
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
          </div>

          <div>
            <p className="text-sm text-[var(--text-secondary)]">
              Do you work one side at a time? (like a single-arm row)
            </p>
            <div className="mt-2 flex gap-2">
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
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Sets you'd recommend">
              <input
                className={inputClass}
                value={sets}
                onChange={(e) => setSets(e.target.value)}
                placeholder="e.g. 3"
                inputMode="numeric"
              />
            </Field>
            <Field label="Reps per set">
              <input
                className={inputClass}
                value={reps}
                onChange={(e) => setReps(e.target.value)}
                placeholder="e.g. 10"
                inputMode="numeric"
              />
            </Field>
            <Field label="Rest between sets (seconds)">
              <input
                className={inputClass}
                value={restSec}
                onChange={(e) => setRestSec(e.target.value)}
                placeholder="e.g. 90"
                inputMode="numeric"
              />
            </Field>
          </div>

          <Field label="How do you do it? (step by step is perfect)">
            <textarea
              className={`${inputClass} min-h-[96px] resize-y`}
              value={howTo}
              onChange={(e) => setHowTo(e.target.value)}
              placeholder={"1. Set up like this…\n2. Then…"}
            />
          </Field>

          <Field label="Why is it great?">
            <textarea
              className={`${inputClass} min-h-[72px] resize-y`}
              value={benefits}
              onChange={(e) => setBenefits(e.target.value)}
              placeholder="What it builds, who it's for, why you love it…"
            />
          </Field>

          <Field label="Mistakes people often make">
            <textarea
              className={`${inputClass} min-h-[72px] resize-y`}
              value={mistakes}
              onChange={(e) => setMistakes(e.target.value)}
              placeholder="Common form slip-ups to watch for…"
            />
          </Field>

          <Field label="Anything else we should know?">
            <textarea
              className={`${inputClass} min-h-[72px] resize-y`}
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              placeholder="Variations, history, who taught it to you…"
            />
          </Field>
        </div>
      </section>

      <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-7">
        <h2
          className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Show us the exercise{" "}
          <span className="text-sm font-normal text-[var(--text-muted)]">
            (optional)
          </span>
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          A link to an image or video of the exercise being done — YouTube,
          Instagram, TikTok, anything works.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Link to an image or video">
            <input
              className={inputClass}
              value={mediaUrl}
              onChange={(e) => setMediaUrl(e.target.value)}
              placeholder="https://…"
              inputMode="url"
            />
          </Field>
          <Field label="Your email — in case we have questions">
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
      </section>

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
            Just add the exercise name and you&apos;re good to go.
          </p>
        )}
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition focus:border-[var(--primary-bright)]";

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm text-[var(--text-secondary)]">
      <span>{label}</span>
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
