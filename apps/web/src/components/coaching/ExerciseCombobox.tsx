"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  loadExerciseCatalog,
  searchExerciseCatalog,
  type CatalogExercise,
} from "@/lib/exercisesApi";

function titleCase(s: string): string {
  return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

/**
 * Exercise name input backed by the shared app catalog. Typing filters real
 * exercises (with demo thumbnails); picking one links the program row to that
 * exercise. Free text is still allowed for anything not in the catalog.
 */
export function ExerciseCombobox({
  value,
  posterUrl,
  className,
  wrapperClassName,
  placeholder = "Search exercises…",
  disabled = false,
  onChangeText,
  onSelectExercise,
  onSubmit,
}: {
  value: string;
  posterUrl?: string | null;
  className?: string;
  wrapperClassName?: string;
  placeholder?: string;
  disabled?: boolean;
  onChangeText: (name: string) => void;
  onSelectExercise: (exercise: CatalogExercise) => void;
  /** Fires on Enter when not accepting a dropdown suggestion (e.g. add free-text rule). */
  onSubmit?: () => void;
}) {
  const [catalog, setCatalog] = useState<CatalogExercise[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void loadExerciseCatalog()
      .then((c) => {
        if (!cancelled) setCatalog(c);
      })
      .catch(() => {
        /* offline / unconfigured — input still works as free text */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function onDocMouseDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, []);

  const suggestions = useMemo(
    () => (open ? searchExerciseCatalog(catalog, value) : []),
    [open, catalog, value],
  );

  const choose = (exercise: CatalogExercise) => {
    onSelectExercise(exercise);
    setOpen(false);
  };

  return (
    <div ref={wrapRef} className={`relative ${wrapperClassName ?? ""}`}>
      <div className="relative">
        {posterUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={posterUrl}
            alt=""
            className="pointer-events-none absolute left-1.5 top-1/2 h-6 w-6 -translate-y-1/2 rounded object-cover"
          />
        ) : null}
        <input
          value={value}
          disabled={disabled}
          onChange={(e) => {
            onChangeText(e.target.value);
            setOpen(true);
            setActiveIdx(0);
          }}
          onFocus={() => {
            if (!disabled) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (open && suggestions[activeIdx]) {
                e.preventDefault();
                choose(suggestions[activeIdx]);
                return;
              }
              if (onSubmit) {
                e.preventDefault();
                onSubmit();
              }
              return;
            }
            if (!open || suggestions.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIdx((i) => Math.min(i + 1, suggestions.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIdx((i) => Math.max(i - 1, 0));
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          className={`w-full ${posterUrl ? "pl-9" : ""} ${className ?? ""}`}
        />
      </div>

      {open && suggestions.length > 0 ? (
        <ul className="absolute z-30 mt-1 max-h-64 w-full min-w-[260px] overflow-auto rounded-xl border border-border-soft bg-surface p-1 shadow-xl">
          {suggestions.map((ex, i) => (
            <li key={ex.id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(ex)}
                onMouseEnter={() => setActiveIdx(i)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition ${
                  i === activeIdx ? "bg-surface-muted" : ""
                }`}
              >
                {ex.poster_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={ex.poster_url}
                    alt=""
                    className="h-8 w-8 shrink-0 rounded object-cover"
                  />
                ) : (
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-surface-muted text-[10px] font-semibold uppercase text-text-muted">
                    {ex.coarse_group.slice(0, 2)}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-text-primary">{ex.name}</span>
                  <span className="block truncate text-[11px] text-text-muted">
                    {titleCase(ex.coarse_group)}
                    {ex.equipment.length ? ` · ${ex.equipment.join(", ")}` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
