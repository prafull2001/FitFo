"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  buildExerciseInsertSql,
  deriveSqlFormFields,
  INCLINE_DUMBBELL_PRESS_EXAMPLE,
  SQL_FIELD_DEFS,
  validateSqlFormFields,
  type ExerciseSuggestionRow,
  type SqlFormFields,
} from "@/lib/exerciseSuggestionSql";

const ID_CHECK_API = "/api/admin/exercise-suggestions/exercise-id-available";
const MIN_AI_LOADING_MS = 900;

interface ExerciseSqlQueryModalProps {
  suggestion: ExerciseSuggestionRow;
  open: boolean;
  onClose: () => void;
}

interface AutofillResponse {
  fields?: SqlFormFields;
  ai_used?: boolean;
  error?: string | null;
}

function isSqlFormFields(value: unknown): value is SqlFormFields {
  if (!value || typeof value !== "object") return false;
  const keys: (keyof SqlFormFields)[] = [
    "exerciseId",
    "exerciseName",
    "coarseGroup",
    "primaryMuscles",
    "secondaryMuscles",
    "equipment",
    "movement",
    "defaultSets",
    "defaultReps",
    "defaultRestSec",
    "defaultDurationSec",
    "unilateral",
    "benefits",
    "commonMistakes",
    "about",
    "stepInstructionsJson",
    "movementPattern",
    "primaryMuscleGroup",
  ];
  return keys.every((key) => key in value);
}

export function ExerciseSqlQueryModal({
  suggestion,
  open,
  onClose,
}: ExerciseSqlQueryModalProps) {
  const [fields, setFields] = useState<SqlFormFields>(() =>
    deriveSqlFormFields(suggestion),
  );
  const [exerciseIdAvailable, setExerciseIdAvailable] = useState<boolean | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiUsed, setAiUsed] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (!suggestion.id) {
      setFields(deriveSqlFormFields(suggestion));
      setAiLoading(false);
      setAiNotice("AI autofill unavailable for this row — using submission defaults.");
      return;
    }

    let cancelled = false;
    setAiLoading(true);
    setAiUsed(false);
    setAiNotice(null);
    setCopied(false);
    setFields(deriveSqlFormFields(suggestion));

    const minDelay = new Promise<void>((resolve) => {
      window.setTimeout(resolve, MIN_AI_LOADING_MS);
    });

    void (async () => {
      try {
        const [res] = await Promise.all([
          fetch(`/api/admin/exercise-suggestions/sql-autofill`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ suggestion_id: suggestion.id }),
            cache: "no-store",
          }),
          minDelay,
        ]);
        if (cancelled) return;

        if (res.status === 401) {
          setAiNotice("Admin session expired — refresh and try again.");
          return;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const data = (await res.json()) as AutofillResponse;
        if (isSqlFormFields(data.fields)) {
          setFields(data.fields);
        }
        setAiUsed(Boolean(data.ai_used));
        if (data.error) {
          setAiNotice(data.error);
        } else if (data.ai_used) {
          setAiNotice("AI filled these fields — verify everything before copying.");
        }
      } catch {
        if (!cancelled) {
          setAiNotice(
            "AI autofill unavailable — using submission defaults. Please review all fields.",
          );
        }
      } finally {
        if (!cancelled) setAiLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, suggestion.id]);

  useEffect(() => {
    if (!open || aiLoading) return;
    const exerciseId = fields.exerciseId.trim().toLowerCase();
    if (!exerciseId || !/^[a-z0-9_]+$/.test(exerciseId)) {
      setExerciseIdAvailable(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetch(
        `${ID_CHECK_API}?exercise_id=${encodeURIComponent(exerciseId)}`,
        { cache: "no-store" },
      )
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<{ available?: boolean }>;
        })
        .then((data) => {
          if (!cancelled) setExerciseIdAvailable(Boolean(data.available));
        })
        .catch(() => {
          if (!cancelled) setExerciseIdAvailable(true);
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [fields.exerciseId, open, aiLoading]);

  const validation = useMemo(
    () => validateSqlFormFields(fields, exerciseIdAvailable),
    [fields, exerciseIdAvailable],
  );

  const sql = useMemo(
    () => (validation.valid ? buildExerciseInsertSql(fields) : ""),
    [fields, validation.valid],
  );

  const setField = useCallback((key: keyof SqlFormFields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
    setCopied(false);
  }, []);

  const copySql = async () => {
    if (!validation.valid || !sql) return;
    await navigator.clipboard.writeText(sql);
    setCopied(true);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sql-query-title"
        className="relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
      >
        <header className="flex items-start justify-between gap-4 border-b border-border-soft px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              Supabase insert
            </p>
            <h2
              id="sql-query-title"
              className="mt-1 text-lg font-semibold text-text-primary"
            >
              {suggestion.name}
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              {aiLoading
                ? "Running AI autofill from the submission…"
                : "Review the fields below, tweak anything, then copy SQL."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
          >
            Close
          </button>
        </header>

        <div className="relative overflow-y-auto px-5 py-4">
          {aiNotice && !aiLoading ? (
            <div
              className={`mb-4 rounded-xl border px-4 py-3 text-sm ${
                aiUsed
                  ? "border-primary/30 bg-primary/10 text-text-primary"
                  : "border-amber-700/40 bg-amber-950/30 text-amber-100"
              }`}
            >
              {aiNotice}
            </div>
          ) : null}

          <details className="rounded-xl border border-border-soft bg-surface-muted p-4 text-xs text-text-secondary">
            <summary className="cursor-pointer font-medium text-text-primary">
              Example: Incline Dumbbell Press
            </summary>
            <p className="mt-3 text-text-secondary">
              Use this as a reference — your suggestion may differ, but the
              shape of each field should look like this.
            </p>
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">
              {SQL_FIELD_DEFS.map(({ key, label }) => (
                <div key={key} className="min-w-0">
                  <dt className="font-medium text-text-primary">{label}</dt>
                  <dd className="mt-0.5 break-words font-mono text-[11px] text-text-secondary">
                    {INCLINE_DUMBBELL_PRESS_EXAMPLE[key]}
                  </dd>
                </div>
              ))}
            </dl>
          </details>

          <div className="mt-3 rounded-xl border border-border-soft bg-surface-muted p-4 text-xs text-text-secondary">
            <p className="font-medium text-text-primary">Quick glossary</p>
            <ul className="mt-2 list-disc space-y-1.5 pl-4">
              <li>
                <strong className="text-text-primary">Coarse group</strong> — one
                library bucket: chest, back, shoulders, arms, legs, core, cardio,
                mobility.
              </li>
              <li>
                <strong className="text-text-primary">Primary / secondary muscles</strong>{" "}
                — free-text muscle names (comma-separated). Primary = main
                movers; secondary = helpers.
              </li>
              <li>
                <strong className="text-text-primary">Primary muscle group</strong>{" "}
                — optional finer tag (chest, lats, quads…). Use{" "}
                <span className="font-mono">NONE</span> if unsure.
              </li>
              <li>
                <strong className="text-text-primary">Movement pattern</strong> —
                optional biomechanics tag (horizontal_push, squat, hinge…). Use{" "}
                <span className="font-mono">NONE</span> if unsure.
              </li>
            </ul>
          </div>

          <div
            className={`relative mt-4 grid gap-3 sm:grid-cols-2 ${
              aiLoading ? "pointer-events-none opacity-40" : ""
            }`}
          >
            {SQL_FIELD_DEFS.map(({ key, label, hint, example, mono }) => (
              <label key={key} className="block">
                <span className="text-xs font-medium text-text-primary">
                  {label}
                </span>
                {hint ? (
                  <span className="mt-0.5 block text-[11px] text-text-muted">
                    {hint}
                  </span>
                ) : null}
                {example ? (
                  <span className="mt-0.5 block text-[11px] text-text-muted">
                    Example:{" "}
                    <span className="font-mono text-text-secondary">{example}</span>
                  </span>
                ) : null}
                <input
                  value={fields[key]}
                  onChange={(e) => setField(key, e.target.value)}
                  disabled={aiLoading}
                  className={`mt-1.5 h-10 w-full rounded-lg border bg-surface px-3 text-sm text-text-primary outline-none focus:border-primary-bright disabled:cursor-wait ${
                    validation.errors[key]
                      ? "border-red-700/60"
                      : "border-border"
                  } ${mono ? "font-mono text-[12px]" : ""}`}
                />
                {!aiLoading && validation.errors[key] ? (
                  <span className="mt-1 block text-[11px] text-red-300">
                    {validation.errors[key]}
                  </span>
                ) : null}
              </label>
            ))}
          </div>

          <div className={`mt-5 ${aiLoading ? "pointer-events-none opacity-40" : ""}`}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-text-primary">SQL preview</p>
              <button
                type="button"
                onClick={() => void copySql()}
                disabled={!validation.valid || aiLoading}
                className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
                  validation.valid && !aiLoading
                    ? "bg-primary text-white hover:bg-primary-bright"
                    : "cursor-not-allowed bg-surface-muted text-text-muted"
                }`}
              >
                {copied ? "Copied" : "Copy SQL"}
              </button>
            </div>
            <textarea
              readOnly
              value={sql}
              placeholder={
                aiLoading
                  ? "Generating SQL…"
                  : validation.valid
                    ? ""
                    : "Fix any highlighted fields above to generate SQL."
              }
              className="mt-2 h-56 w-full resize-y rounded-xl border border-border bg-[#0d0d0f] px-3 py-3 font-mono text-[11px] leading-relaxed text-text-secondary outline-none"
            />
          </div>

          {aiLoading ? (
            <div className="absolute inset-0 flex items-center justify-center bg-surface/80 backdrop-blur-[1px]">
              <div className="mx-4 max-w-sm rounded-2xl border border-border bg-surface px-6 py-5 text-center shadow-2xl">
                <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
                <p className="mt-4 text-sm font-semibold text-text-primary">
                  AI autofill running
                </p>
                <p className="mt-1 text-xs text-text-secondary">
                  Drafting catalog fields from the submission…
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
