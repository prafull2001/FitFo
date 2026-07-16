"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  fetchClientDiet,
  updateClientDiet,
  type ClientDiet,
  type DietGoalTier,
} from "@/lib/coachingApi";
import { formatIntakeGoal } from "@/lib/clientIntakeDisplay";

const TIERS: { key: DietGoalTier; label: string; hint: string }[] = [
  { key: "cut", label: "Cut", hint: "−500 kcal" },
  { key: "maintain", label: "Maintain", hint: "maintenance" },
  { key: "bulk", label: "Bulk", hint: "+500 kcal" },
];

/** Protein/carbs = 4 kcal/g, fat = 9 kcal/g. */
const MACRO_KCAL = { protein_g: 4, carbs_g: 4, fat_g: 9 } as const;

type MacroKey = "calories" | "protein_g" | "carbs_g" | "fat_g";

function fmtNum(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString();
}

function tierAnchor(diet: ClientDiet, tier: DietGoalTier): number | null {
  if (tier === "cut") return diet.cut_calories;
  if (tier === "bulk") return diet.bulk_calories;
  return diet.maintenance_calories;
}

function toDraft(diet: ClientDiet): Record<MacroKey, string> {
  const t = diet.targets;
  return {
    calories: t.calories == null ? "" : String(Math.round(t.calories)),
    protein_g: t.protein_g == null ? "" : String(Math.round(t.protein_g)),
    carbs_g: t.carbs_g == null ? "" : String(Math.round(t.carbs_g)),
    fat_g: t.fat_g == null ? "" : String(Math.round(t.fat_g)),
  };
}

function parseDraft(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Small labelled chip; tone "warn" for allergies / foods to avoid. */
function Chip({ children, tone = "default" }: { children: React.ReactNode; tone?: "default" | "warn" }) {
  const toneClass =
    tone === "warn"
      ? "border-red-500/30 bg-red-500/10 text-red-200/90"
      : "border-border-soft bg-surface-muted text-text-secondary";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[12px] font-medium ${toneClass}`}>
      {children}
    </span>
  );
}

function ConstraintGroup({
  label,
  items,
  notes,
  tone,
}: {
  label: string;
  items: string[];
  notes?: string | null;
  tone?: "default" | "warn";
}) {
  const clean = items.filter((s) => s && s.trim());
  if (clean.length === 0 && !notes?.trim()) return null;
  return (
    <div className="space-y-1.5">
      <span className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</span>
      {clean.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {clean.map((item, i) => (
            <Chip key={`${label}-${i}`} tone={tone}>
              {item}
            </Chip>
          ))}
        </div>
      ) : null}
      {notes?.trim() ? (
        <p className="whitespace-pre-wrap text-[13px] leading-snug text-text-secondary">{notes}</p>
      ) : null}
    </div>
  );
}

function ConstraintText({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value?.trim()) return null;
  return (
    <div className="space-y-1">
      <span className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</span>
      <p className="whitespace-pre-wrap text-[13px] leading-snug text-text-secondary">{value}</p>
    </div>
  );
}

function StatCell({ label, value }: { label: string; value: string }) {
  if (value === "—") return null;
  return (
    <div className="rounded-lg border border-border-soft bg-surface-muted/60 px-3 py-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-0.5 text-sm font-semibold text-text-primary">{value}</p>
    </div>
  );
}

function MacroInput({
  label,
  suffix,
  value,
  kcal,
  onChange,
}: {
  label: string;
  suffix: string;
  value: string;
  kcal?: number | null;
  onChange: (v: string) => void;
}) {
  return (
    <div className="rounded-xl border border-border-soft bg-surface-muted/60 px-3 py-3">
      <label className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</label>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full min-w-0 bg-transparent text-lg font-bold text-text-primary outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
        <span className="shrink-0 text-xs text-text-muted">{suffix}</span>
      </div>
      {kcal != null && Number.isFinite(kcal) ? (
        <p className="mt-1 text-[11px] text-text-muted">{fmtNum(kcal)} kcal</p>
      ) : null}
    </div>
  );
}

export function ClientDietPanel({ clientId }: { clientId: string }) {
  const [diet, setDiet] = useState<ClientDiet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingTier, setSavingTier] = useState<DietGoalTier | null>(null);
  const [savingMacros, setSavingMacros] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<MacroKey, string>>({
    calories: "",
    protein_g: "",
    carbs_g: "",
    fat_g: "",
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchClientDiet(clientId)
      .then((d) => {
        if (cancelled) return;
        setDiet(d);
        setDraft(toDraft(d));
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load diet.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const applyDiet = useCallback((next: ClientDiet) => {
    setDiet(next);
    setDraft(toDraft(next));
  }, []);

  const selectTier = useCallback(
    async (tier: DietGoalTier) => {
      if (!diet || savingTier || tier === diet.goal_tier) return;
      setSavingTier(tier);
      setSaveError(null);
      try {
        const next = await updateClientDiet(clientId, { goal_tier: tier });
        applyDiet(next);
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : "Couldn't switch tier.");
      } finally {
        setSavingTier(null);
      }
    },
    [applyDiet, clientId, diet, savingTier],
  );

  const macrosDirty = useMemo(() => {
    if (!diet) return false;
    const original = toDraft(diet);
    return (Object.keys(original) as MacroKey[]).some((k) => original[k] !== draft[k]);
  }, [diet, draft]);

  const saveMacros = useCallback(async () => {
    if (!diet || savingMacros) return;
    setSavingMacros(true);
    setSaveError(null);
    try {
      const next = await updateClientDiet(clientId, {
        calories: parseDraft(draft.calories),
        protein_g: parseDraft(draft.protein_g),
        carbs_g: parseDraft(draft.carbs_g),
        fat_g: parseDraft(draft.fat_g),
      });
      applyDiet(next);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Couldn't save macros.");
    } finally {
      setSavingMacros(false);
    }
  }, [applyDiet, clientId, diet, draft, savingMacros]);

  const setMacro = useCallback((key: MacroKey, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }, []);

  if (loading) {
    return (
      <section className="flex items-center justify-center gap-3 rounded-xl border border-border-soft bg-surface-muted/40 py-16">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-border-soft border-t-primary" />
        <p className="text-sm text-text-muted">Loading diet…</p>
      </section>
    );
  }

  if (error || !diet) {
    return (
      <section className="rounded-xl border border-dashed border-border-soft bg-surface-muted/40 p-8 text-center">
        <p className="text-sm font-semibold text-text-primary">Couldn&apos;t load diet</p>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
          {error || "No diet data is available for this client yet."}
        </p>
      </section>
    );
  }

  const c = diet.constraints;
  const proteinKcal = parseDraft(draft.protein_g) != null ? parseDraft(draft.protein_g)! * MACRO_KCAL.protein_g : null;
  const carbsKcal = parseDraft(draft.carbs_g) != null ? parseDraft(draft.carbs_g)! * MACRO_KCAL.carbs_g : null;
  const fatKcal = parseDraft(draft.fat_g) != null ? parseDraft(draft.fat_g)! * MACRO_KCAL.fat_g : null;
  const macroKcalSum =
    proteinKcal != null || carbsKcal != null || fatKcal != null
      ? (proteinKcal ?? 0) + (carbsKcal ?? 0) + (fatKcal ?? 0)
      : null;

  const manuallyAdjusted = diet.source === "coach" || diet.source === "manual";

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wide text-primary">Diet</p>
        {manuallyAdjusted ? (
          <span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/12 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
            {diet.source === "coach" ? "Coach adjusted" : "Manually adjusted"}
          </span>
        ) : (
          <span className="inline-flex items-center rounded-full border border-border-soft bg-surface-muted px-2.5 py-0.5 text-[11px] font-medium text-text-muted">
            Computed default
          </span>
        )}
      </div>

      {/* Calorie target + tier selector */}
      <div className="rounded-xl border border-border-soft bg-surface p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
              Daily calorie target
            </p>
            <p className="mt-1 flex items-baseline gap-1.5">
              <span className="text-4xl font-bold leading-none text-text-primary">
                {fmtNum(diet.targets.calories)}
              </span>
              <span className="text-sm text-text-muted">kcal</span>
            </p>
          </div>
          <p className="text-xs text-text-muted">
            Maintenance ≈ {fmtNum(diet.maintenance_calories)} kcal
            {diet.bmr != null ? ` · BMR ${fmtNum(diet.bmr)}` : ""}
          </p>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {TIERS.map((tier) => {
            const active = diet.goal_tier === tier.key;
            const busy = savingTier === tier.key;
            return (
              <button
                key={tier.key}
                type="button"
                onClick={() => void selectTier(tier.key)}
                disabled={savingTier != null}
                className={`flex flex-col items-center gap-0.5 rounded-xl border px-2 py-3 text-center transition disabled:cursor-not-allowed disabled:opacity-70 ${
                  active
                    ? "border-primary bg-primary-soft text-primary-soft-text"
                    : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/35 hover:text-text-primary"
                }`}
              >
                <span className="text-sm font-bold">{tier.label}</span>
                <span className={`text-base font-semibold ${active ? "text-primary" : "text-text-primary"}`}>
                  {busy ? "…" : fmtNum(tierAnchor(diet, tier.key))}
                </span>
                <span className="text-[10px] uppercase tracking-wide text-text-muted">{tier.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Macros */}
      <div className="rounded-xl border border-border-soft bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">Macros</p>
          {macroKcalSum != null ? (
            <p className="text-[11px] text-text-muted">Macros ≈ {fmtNum(macroKcalSum)} kcal</p>
          ) : null}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <MacroInput
            label="Calories"
            suffix="kcal"
            value={draft.calories}
            onChange={(v) => setMacro("calories", v)}
          />
          <MacroInput
            label="Protein"
            suffix="g"
            value={draft.protein_g}
            kcal={proteinKcal}
            onChange={(v) => setMacro("protein_g", v)}
          />
          <MacroInput
            label="Carbs"
            suffix="g"
            value={draft.carbs_g}
            kcal={carbsKcal}
            onChange={(v) => setMacro("carbs_g", v)}
          />
          <MacroInput
            label="Fat"
            suffix="g"
            value={draft.fat_g}
            kcal={fatKcal}
            onChange={(v) => setMacro("fat_g", v)}
          />
        </div>
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={() => void saveMacros()}
            disabled={!macrosDirty || savingMacros}
            className="rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
          >
            {savingMacros ? "Saving…" : "Save macros"}
          </button>
          {macrosDirty && !savingMacros ? (
            <button
              type="button"
              onClick={() => diet && setDraft(toDraft(diet))}
              className="text-sm font-medium text-text-muted transition hover:text-text-primary"
            >
              Reset
            </button>
          ) : null}
          {saveError ? <span className="text-sm text-red-400">{saveError}</span> : null}
        </div>
      </div>

      {/* Other computed targets */}
      {diet.targets.water_oz != null ||
      diet.targets.steps != null ||
      diet.targets.meals_per_day != null ? (
        <div className="grid grid-cols-3 gap-2">
          <StatCell label="Water" value={diet.targets.water_oz != null ? `${fmtNum(diet.targets.water_oz)} oz` : "—"} />
          <StatCell label="Steps" value={fmtNum(diet.targets.steps)} />
          <StatCell
            label="Meals / day"
            value={diet.targets.meals_per_day != null ? String(diet.targets.meals_per_day) : "—"}
          />
        </div>
      ) : null}

      {/* Dietary constraints */}
      <div className="rounded-xl border border-border-soft bg-surface p-5">
        <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">Dietary constraints</p>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatCell label="Sex" value={c.sex ?? "—"} />
          <StatCell label="Age" value={c.age != null ? String(c.age) : "—"} />
          <StatCell label="Height" value={c.height_in != null ? `${fmtNum(c.height_in)} in` : "—"} />
          <StatCell label="Weight" value={c.weight_lbs != null ? `${fmtNum(c.weight_lbs)} lbs` : "—"} />
        </div>

        <div className="mt-4 space-y-4">
          <ConstraintText
            label="Primary goal"
            value={formatIntakeGoal(c.primary_goal) ?? c.primary_goal}
          />
          <ConstraintGroup label="Allergies" items={c.allergies} notes={c.allergy_notes} tone="warn" />
          <ConstraintGroup
            label="Dietary restrictions"
            items={c.dietary_restrictions}
            notes={c.diet_notes}
          />
          <ConstraintText label="Foods to avoid" value={c.foods_avoid} />
          <ConstraintGroup
            label="Health conditions"
            items={c.medical_conditions}
            notes={c.medical_notes}
            tone="warn"
          />
          <ConstraintGroup label="Supplements" items={c.supplements} notes={c.supplement_notes} />
        </div>

        {c.allergies.length === 0 &&
        c.dietary_restrictions.length === 0 &&
        c.medical_conditions.length === 0 &&
        c.supplements.length === 0 &&
        !c.foods_avoid?.trim() &&
        !c.primary_goal?.trim() &&
        !c.allergy_notes?.trim() &&
        !c.diet_notes?.trim() &&
        !c.medical_notes?.trim() &&
        !c.supplement_notes?.trim() ? (
          <p className="mt-3 text-sm text-text-muted">
            No dietary restrictions, allergies, or conditions on file.
          </p>
        ) : null}
      </div>
    </section>
  );
}
