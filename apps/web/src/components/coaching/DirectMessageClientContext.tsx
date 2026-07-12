"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Camera, ExternalLink, Loader2, UserRound } from "lucide-react";

import {
  CoachingApiError,
  fetchClientDeepDive,
  type ClientDeepDive,
  type CoachRoomChatMessage,
  type CohortClient,
} from "@/lib/coachingApi";
import {
  buildDirectMessageProfileSummary,
  buildDmNutritionTargets,
  calculateTargetMacros,
  CALORIE_MODE_HEADINGS,
  CALORIE_MODE_LABELS,
  CALORIE_MODE_ORDER,
  calorieModeDifferenceLabel,
  deriveClientPlanStatus,
  deriveDefaultCalorieMode,
  isCalorieTargetMode,
  type CalorieTargetMode,
  type NutritionTargets,
} from "@/lib/directMessageClientContext";

function StatTile({ label, value }: { label: string; value: string | null | undefined }) {
  const has = Boolean(value);
  return (
    <div
      className={`rounded-xl border px-2 py-2.5 text-center transition ${
        has
          ? "border-primary/25 bg-primary/[0.06]"
          : "border-border-soft bg-surface-muted/40"
      }`}
    >
      <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</p>
      <p
        className={`mt-0.5 truncate text-[17px] font-bold ${
          has ? "text-text-primary" : "text-text-muted"
        }`}
      >
        {value || "—"}
      </p>
    </div>
  );
}

const MACRO_STYLES = {
  protein: { label: "Protein", bar: "bg-primary" },
  carbs: { label: "Carbs", bar: "bg-sky-400" },
  fat: { label: "Fat", bar: "bg-amber-400" },
} as const;

function MacroRow({
  kind,
  grams,
  kcal,
  total,
}: {
  kind: keyof typeof MACRO_STYLES;
  grams: number;
  kcal: number;
  /** Denominator for the proportion bar — the current target calories. */
  total: number;
}) {
  const style = MACRO_STYLES[kind];
  const pct = total > 0 ? Math.min(100, Math.round((kcal / total) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[12px] font-semibold text-text-secondary">{style.label}</span>
        <span className="text-[13px] font-bold tabular-nums text-text-primary transition-all duration-300">
          {grams}
          <span className="ml-0.5 text-[11px] font-medium text-text-muted">g</span>
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted">
        <div
          className={`h-full rounded-full ${style.bar} transition-[width] duration-300 ease-out`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function CalorieModeControl({
  mode,
  onChange,
}: {
  mode: CalorieTargetMode;
  onChange: (mode: CalorieTargetMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Calorie target mode"
      className="flex gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {CALORIE_MODE_ORDER.map((option) => {
        const active = option === mode;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option)}
            className={`flex min-h-[34px] min-w-[52px] flex-1 items-center justify-center rounded-lg border px-1 py-1 text-center text-[9.5px] font-bold uppercase leading-[1.15] tracking-tight transition-colors ${
              active
                ? "border-primary bg-primary/15 text-primary"
                : "border-border-soft bg-surface-muted/40 text-text-muted hover:border-primary/30 hover:text-text-secondary"
            }`}
          >
            <span className="block">
              {CALORIE_MODE_LABELS[option].split(" ").map((word) => (
                <span key={word} className="block">
                  {word}
                </span>
              ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function NutritionCard({
  targets,
  mode,
  onModeChange,
}: {
  targets: NutritionTargets | null;
  mode: CalorieTargetMode;
  onModeChange: (mode: CalorieTargetMode) => void;
}) {
  if (!targets) {
    return (
      <section className="rounded-xl border border-dashed border-border-soft bg-surface-muted/30 px-3.5 py-4 text-center">
        <p className="text-[12px] font-semibold text-text-secondary">Maintenance & macros</p>
        <p className="mt-1 text-[12px] leading-snug text-text-muted">
          Add age &amp; height to calculate targets.
        </p>
      </section>
    );
  }

  const days = targets.daysPerWeek;
  const basis = [
    "Mifflin-St Jeor",
    days ? `${days} day${days === 1 ? "" : "s"}/wk` : null,
    targets.sexKnown ? null : "sex est.",
  ]
    .filter(Boolean)
    .join(" · ");

  const macros = calculateTargetMacros({
    maintenanceCalories: targets.maintenance,
    weightLb: targets.weightLbs,
    mode,
  });
  const proteinKcal = macros.proteinGrams * 4;
  const carbsKcal = macros.carbGrams * 4;
  const fatKcal = macros.fatGrams * 9;

  return (
    <section className="overflow-hidden rounded-xl border border-primary/25 bg-primary/[0.06]">
      <div className="px-3.5 pt-3.5 pb-3">
        <CalorieModeControl mode={mode} onChange={onModeChange} />
        <div className="mt-3 text-center">
          <p className="text-[10px] font-bold uppercase tracking-wide text-primary">
            {CALORIE_MODE_HEADINGS[mode]}
          </p>
          <p className="mt-0.5 text-[26px] font-extrabold leading-none tabular-nums text-text-primary transition-all duration-300">
            {macros.targetCalories.toLocaleString()}
            <span className="ml-1 text-[12px] font-semibold text-text-muted">kcal / day</span>
          </p>
          <p className="mt-1 text-[11px] font-semibold text-text-secondary transition-colors duration-300">
            {calorieModeDifferenceLabel(mode)}
          </p>
          <p className="mt-0.5 text-[11px] text-text-muted">{basis}</p>
        </div>
      </div>
      <div className="space-y-2.5 border-t border-primary/15 bg-surface/40 px-3.5 py-3">
        <MacroRow
          kind="protein"
          grams={macros.proteinGrams}
          kcal={proteinKcal}
          total={macros.targetCalories}
        />
        <MacroRow
          kind="carbs"
          grams={macros.carbGrams}
          kcal={carbsKcal}
          total={macros.targetCalories}
        />
        <MacroRow
          kind="fat"
          grams={macros.fatGrams}
          kcal={fatKcal}
          total={macros.targetCalories}
        />
      </div>
    </section>
  );
}

// Per-client persistence of the coach's chosen calorie mode (survives refresh /
// reopening the client). Scoped to the coach's browser — no backend write.
const CALORIE_MODE_STORAGE_PREFIX = "fitfo:dm-calorie-mode:";

function readStoredCalorieMode(clientId: string): CalorieTargetMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${CALORIE_MODE_STORAGE_PREFIX}${clientId}`);
    return isCalorieTargetMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredCalorieMode(clientId: string, mode: CalorieTargetMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${CALORIE_MODE_STORAGE_PREFIX}${clientId}`, mode);
  } catch {
    // Ignore quota / privacy-mode failures — the mode just won't persist.
  }
}

function StatusPill({
  headline,
  detail,
  tone,
}: {
  headline: string;
  detail: string;
  tone: "ok" | "warn" | "muted";
}) {
  const toneClass =
    tone === "ok"
      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
      : tone === "warn"
        ? "border-amber-500/35 bg-amber-500/10 text-amber-100"
        : "border-border-soft bg-surface-muted text-text-secondary";
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${toneClass}`}>
      <p className="text-[13px] font-semibold">{headline}</p>
      <p className="mt-1 text-[12px] leading-snug opacity-90">{detail}</p>
    </div>
  );
}

export function DirectMessageClientContext({
  clientId,
  cohortClient,
  onOpenProgram,
  onOpenProfile,
  onOpenCheckIns,
}: {
  clientId: string;
  cohortClient?: CohortClient | null;
  /** Kept for API compatibility with the chat surface; not rendered here. */
  messages?: CoachRoomChatMessage[];
  meId?: string;
  onOpenProgram?: () => void;
  onOpenProfile?: () => void;
  onOpenCheckIns?: () => void;
}) {
  const [deep, setDeep] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [calorieMode, setCalorieMode] = useState<CalorieTargetMode | null>(() =>
    readStoredCalorieMode(clientId),
  );

  // Reload the stored mode when the coach switches to a different client.
  useEffect(() => {
    setCalorieMode(readStoredCalorieMode(clientId));
  }, [clientId]);

  // Once the client's data loads, default from their intake goal — unless a
  // stored or manually-chosen mode already exists for this client.
  useEffect(() => {
    if (!deep) return;
    setCalorieMode((prev) => prev ?? deriveDefaultCalorieMode(deep));
  }, [deep]);

  const handleModeChange = useCallback(
    (next: CalorieTargetMode) => {
      setCalorieMode(next);
      writeStoredCalorieMode(clientId, next);
    },
    [clientId],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchClientDeepDive(clientId)
      .then((data) => {
        if (!cancelled) {
          setDeep(data);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof CoachingApiError ? e.message : "Couldn't load profile.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const profile = useMemo(
    () => buildDirectMessageProfileSummary(deep, cohortClient ?? null),
    [cohortClient, deep],
  );
  const planStatus = useMemo(() => deriveClientPlanStatus(deep), [deep]);
  const targets = useMemo(
    () => buildDmNutritionTargets(deep, cohortClient ?? null, profile.summary.daysPerWeek),
    [cohortClient, deep, profile.summary.daysPerWeek],
  );

  const goalLine = [profile.summary.goal, profile.summary.trainingExperience]
    .filter(Boolean)
    .join(" · ");

  return (
    <aside className="flex w-[min(100%,320px)] shrink-0 flex-col border-l border-border-soft bg-surface-muted/20">
      <div className="border-b border-border-soft px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wide text-primary">Client context</p>
            <p className="truncate text-[14px] font-semibold text-text-primary">{profile.displayName}</p>
          </div>
          {onOpenProfile ? (
            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-soft px-2.5 py-1 text-[11px] font-semibold text-text-secondary transition hover:border-primary/40 hover:text-primary"
            >
              <UserRound size={12} />
              Profile
            </button>
          ) : null}
        </div>
        {profile.email ? (
          <p className="mt-1 truncate text-[12px] text-text-muted">{profile.email}</p>
        ) : null}
        {goalLine ? (
          <p className="mt-1.5 truncate text-[12px] font-medium text-text-secondary">{goalLine}</p>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="flex items-center gap-2 py-8 text-[13px] text-text-muted">
            <Loader2 className="animate-spin" size={16} />
            Loading profile…
          </div>
        ) : error ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-200">
            {error}
          </p>
        ) : null}

        {!loading ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              <StatTile label="Age" value={profile.age} />
              <StatTile label="Height" value={profile.height} />
              <StatTile label="Weight" value={profile.weight} />
            </div>

            <NutritionCard
              targets={targets}
              mode={calorieMode ?? "maintain"}
              onModeChange={handleModeChange}
            />

            <div className="grid gap-2">
              {onOpenCheckIns ? (
                <button
                  type="button"
                  onClick={onOpenCheckIns}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-[12px] font-semibold text-primary transition hover:bg-primary/20"
                >
                  <Camera size={14} />
                  View check-ins & progress pics
                </button>
              ) : null}
              {onOpenProgram ? (
                <button
                  type="button"
                  onClick={onOpenProgram}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border-soft px-3 py-2 text-[12px] font-semibold text-text-secondary transition hover:border-primary/40 hover:text-primary"
                >
                  <ExternalLink size={14} />
                  Open program editor
                </button>
              ) : null}
            </div>

            <section className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">Plan status</p>
              <StatusPill {...planStatus} />
            </section>
          </>
        ) : null}
      </div>
    </aside>
  );
}
