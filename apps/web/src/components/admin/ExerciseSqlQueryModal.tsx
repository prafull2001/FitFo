"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  buildExerciseInsertSql,
  deriveSqlFormFields,
  SQL_FIELD_DEFS,
  validateSqlFormFields,
  type ExerciseSuggestionRow,
  type SqlFormFields,
} from "@/lib/exerciseSuggestionSql";

const ID_CHECK_API = "/api/admin/exercise-suggestions/exercise-id-available";

interface ExerciseSqlQueryModalProps {
  suggestion: ExerciseSuggestionRow;
  open: boolean;
  onClose: () => void;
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

  useEffect(() => {
    if (!open) return;
    setFields(deriveSqlFormFields(suggestion));
    setCopied(false);
  }, [open, suggestion]);

  useEffect(() => {
    if (!open) return;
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
  }, [fields.exerciseId, open]);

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
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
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
              Fill every field below. Copy unlocks when validation passes.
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

        <div className="overflow-y-auto px-5 py-4">
          <div className="rounded-xl border border-border-soft bg-surface-muted p-4 text-xs text-text-secondary">
            <p className="font-medium text-text-primary">How to fill it out</p>
            <p className="mt-2">
              Replace each value with valid catalog data. Use{" "}
              <span className="font-mono text-text-primary">NONE</span> for
              optional about / movement pattern / primary muscle group when you
              want to skip them. Exercise id must be unique and lowercase.
            </p>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {SQL_FIELD_DEFS.map(({ key, label, hint, mono }) => (
              <label key={key} className="block">
                <span className="text-xs font-medium text-text-primary">
                  {label}
                </span>
                {hint ? (
                  <span className="mt-0.5 block text-[11px] text-text-muted">
                    {hint}
                  </span>
                ) : null}
                <input
                  value={fields[key]}
                  onChange={(e) => setField(key, e.target.value)}
                  className={`mt-1.5 h-10 w-full rounded-lg border bg-surface px-3 text-sm text-text-primary outline-none focus:border-primary-bright ${
                    validation.errors[key]
                      ? "border-red-700/60"
                      : "border-border"
                  } ${mono ? "font-mono text-[12px]" : ""}`}
                />
                {validation.errors[key] ? (
                  <span className="mt-1 block text-[11px] text-red-300">
                    {validation.errors[key]}
                  </span>
                ) : null}
              </label>
            ))}
          </div>

          <div className="mt-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-text-primary">SQL preview</p>
              <button
                type="button"
                onClick={() => void copySql()}
                disabled={!validation.valid}
                className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
                  validation.valid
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
                validation.valid
                  ? ""
                  : "Complete and fix all fields above to generate SQL."
              }
              className="mt-2 h-56 w-full resize-y rounded-xl border border-border bg-[#0d0d0f] px-3 py-3 font-mono text-[11px] leading-relaxed text-text-secondary outline-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
